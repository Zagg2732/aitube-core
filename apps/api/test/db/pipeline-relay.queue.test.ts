// outbox → BullMQ relay 통합 테스트(실제 Postgres·Redis). npm run verify:queue(scripts/verify-queue.mjs)가 격리 Compose(postgres·redis, 임의 포트)를 띄우고
// 마이그레이션을 적용한 뒤 실행한다. 합성 영상 ID만 쓴다. 매 테스트 전에 pipeline 테이블과 Redis DB를 비운다.
// Redis 장애 테스트는 같은 격리 프로젝트의 redis 서비스를 멈췄다가 다시 띄운다(사용자 스택은 건드리지 않음).
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  DISPATCH_JOB_NAME,
  type DispatchPayload,
  dispatchJobId,
  FRESH_QUEUE,
  transcribeJobKey,
} from '@aitube/job-contracts'
import { Logger, type LoggerService } from '@nestjs/common'
import { Queue } from 'bullmq'
import { asc, isNull } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Redis } from 'ioredis'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DbWriteError } from '../../src/common/database/db-write.js'
import {
  BullMqJobQueue,
  DISPATCH_JOB_OPTIONS,
  JobQueueError,
  type JobQueuePort,
} from '../../src/modules/pipeline/client/job-queue.client.js'
import { PipelineRelayService } from '../../src/modules/pipeline/pipeline.service.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'
import { dispatchOutbox } from '../../src/modules/pipeline/schema/pipeline.schema.js'

/** 정제된 큐 발행 오류 메시지 */
const SANITIZED_PUBLISH_ERROR_PATTERN = /^큐 발행 (실패\(코드 [A-Za-z0-9_]+\)|시간 초과)$/

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
const testRedisUrl = process.env.AITUBE_TEST_REDIS_URL
const composeFile = process.env.AITUBE_TEST_COMPOSE_FILE
const composeProject = process.env.AITUBE_TEST_COMPOSE_PROJECT
if (!testDatabaseUrl || !testRedisUrl || !composeFile || !composeProject) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL·AITUBE_TEST_REDIS_URL 등이 없습니다. 큐 테스트는 npm run verify:queue로 실행하세요.',
  )
}
const redisPort = new URL(testRedisUrl).port
const composeArgs = ['compose', '-f', composeFile, '-p', composeProject]

const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 12 })
const db = drizzle(pool)
const repository = new PipelineRepository(db)
const queue = new BullMqJobQueue({ url: testRedisUrl, commandTimeoutMs: 1000 })
// 검사용 연결(발행 경로와 별개)
const inspectRedis = new Redis(testRedisUrl, { maxRetriesPerRequest: 1 })
inspectRedis.on('error', () => {}) // Redis 중단 중 재연결 오류는 무시
const inspectQueue = new Queue(FRESH_QUEUE, { connection: inspectRedis })
inspectQueue.on('error', () => {})

const execFileAsync = promisify(execFile)

async function submit(count: number, offset = 0): Promise<DispatchPayload[]> {
  const payloads: DispatchPayload[] = []
  for (let n = offset; n < offset + count; n += 1) {
    const params = { videoId: videoId(n), whisperModel: 'large-v3' }
    const jobKey = transcribeJobKey(params)
    await repository.insertQueuedJob({
      jobKey,
      kind: 'transcribe',
      videoId: params.videoId,
      params,
    })
    payloads.push({ jobKey, generation: 1 })
  }
  return payloads
}

/** 발행 호출을 세는 큐 포트(실제 BullMQ 발행은 그대로) */
function countingQueue(calls: string[]): JobQueuePort {
  return {
    publish: async (payload) => {
      calls.push(dispatchJobId(payload))
      await queue.publish(payload)
    },
    findDispatchJobState: (payload) => queue.findDispatchJobState(payload),
  }
}

beforeEach(async () => {
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs CASCADE')
  await inspectRedis.flushdb()
})

afterAll(async () => {
  await queue.onApplicationShutdown()
  await inspectQueue.close()
  inspectRedis.disconnect()
  await pool.end()
})

describe('outbox relay(실제 PG·Redis)', () => {
  it('미발행 행을 BullMQ에 jobId <job_key>-g<세대>·식별자만 담은 페이로드·attempts 1로 발행하고 relayed_at을 채운다', async () => {
    const payloads = await submit(2)
    await expect(relayWith(queue, 50).relayBatch()).resolves.toBe(2)

    for (const payload of payloads) {
      const job = await inspectQueue.getJob(`${payload.jobKey}-g1`)
      expect(job?.name).toBe(DISPATCH_JOB_NAME)
      expect(job?.data).toEqual(payload)
      expect(Object.keys(job?.data ?? {}).sort()).toEqual(['generation', 'jobKey'])
      expect(job?.opts).toMatchObject({
        attempts: 1,
        removeOnComplete: DISPATCH_JOB_OPTIONS.removeOnComplete,
        removeOnFail: DISPATCH_JOB_OPTIONS.removeOnFail,
      })
    }
    expect((await outbox()).every((row) => row.relayedAt instanceof Date)).toBe(true)
    // 다음 주기에는 발행할 행이 없다
    await expect(relayWith(queue, 50).relayBatch()).resolves.toBe(0)
    expect(await queuedJobIds()).toHaveLength(2)
  })

  it('배치 크기만큼만 id 순서로 발행하고 나머지는 다음 배치로 남긴다', async () => {
    const payloads = await submit(5)
    await expect(relayWith(queue, 3).relayBatch()).resolves.toBe(3)
    expect(await pendingCount()).toBe(2)
    expect(await queuedJobIds()).toEqual(payloads.slice(0, 3).map(dispatchJobId).sort())
  })

  it('같은 잡이라도 세대가 다르면 다른 jobId로 각각 발행된다', async () => {
    const [payload] = await submit(1)
    await pool.query('INSERT INTO pipeline.dispatch_outbox (job_key, generation) VALUES ($1, 2)', [
      payload.jobKey,
    ])
    await expect(relayWith(queue, 50).relayBatch()).resolves.toBe(2)
    expect(await queuedJobIds()).toEqual([`${payload.jobKey}-g1`, `${payload.jobKey}-g2`])
  })

  it('발행 뒤 커밋이 실패하면 relayed_at은 그대로이고, 다음 주기 재발행은 같은 jobId라 BullMQ 잡은 1개다', async () => {
    const [payload] = await submit(1)
    // 커밋 시점에 실패하는 지연 제약 트리거(커밋 응답 유실 재현)
    await pool.query(`
      CREATE FUNCTION pipeline.test_fail_commit() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'synthetic commit failure'; END $$;
      CREATE CONSTRAINT TRIGGER test_fail_commit AFTER UPDATE ON pipeline.dispatch_outbox
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pipeline.test_fail_commit();
    `)
    try {
      const failed = relayWith(queue, 50).relayBatch()
      await expect(failed).rejects.toBeInstanceOf(DbWriteError)
      await expect(failed).rejects.toMatchObject({ code: 'P0001' })
      expect(await pendingCount()).toBe(1)
      expect(await queuedJobIds()).toEqual([`${payload.jobKey}-g1`])
    } finally {
      await pool.query(`
        DROP TRIGGER test_fail_commit ON pipeline.dispatch_outbox;
        DROP FUNCTION pipeline.test_fail_commit();
      `)
    }
    const calls: string[] = []
    await expect(relayWith(countingQueue(calls), 50).relayBatch()).resolves.toBe(1)
    expect(calls).toEqual([`${payload.jobKey}-g1`]) // 실제로 다시 발행했고
    expect(await queuedJobIds()).toEqual([`${payload.jobKey}-g1`]) // BullMQ가 중복을 흡수했다
    expect(await pendingCount()).toBe(0)
  })

  it('relayed_at은 발행이 성공한 뒤에만 기록한다: 기록 단계가 실패해도 발행된 잡은 남고 행은 미발행으로 남는다', async () => {
    const [payload] = await submit(1)
    await pool.query(`
      CREATE FUNCTION pipeline.test_fail_mark() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'synthetic mark failure'; END $$;
      CREATE TRIGGER test_fail_mark BEFORE UPDATE ON pipeline.dispatch_outbox
        FOR EACH ROW EXECUTE FUNCTION pipeline.test_fail_mark();
    `)
    try {
      await expect(relayWith(queue, 50).relayBatch()).rejects.toBeInstanceOf(DbWriteError)
      expect(await queuedJobIds()).toEqual([`${payload.jobKey}-g1`])
      expect(await pendingCount()).toBe(1)
    } finally {
      await pool.query(`
        DROP TRIGGER test_fail_mark ON pipeline.dispatch_outbox;
        DROP FUNCTION pipeline.test_fail_mark();
      `)
    }
    await expect(relayWith(queue, 50).relayBatch()).resolves.toBe(1)
    expect(await queuedJobIds()).toEqual([`${payload.jobKey}-g1`])
  })

  it('다른 relay가 잠근 행은 기다리지 않고 건너뛴다(SKIP LOCKED): 잠긴 동안에도 나머지 행을 발행한다', async () => {
    const payloads = await submit(10)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let firstStarted: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve
    })
    const slowQueue: JobQueuePort = {
      publish: async (payload) => {
        firstStarted()
        await gate
        await queue.publish(payload)
      },
      findDispatchJobState: (payload) => queue.findDispatchJobState(payload),
    }
    const first = relayWith(slowQueue, 5).relayBatch() // 1~5행을 잠근 채 대기
    await started

    const calls: string[] = []
    const second = relayWith(countingQueue(calls), 5).relayBatch()
    const outcome = await Promise.race([
      second.then((count) => ({ count })),
      new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 3000)),
    ])
    release()
    await first
    await second
    expect(outcome).toEqual({ count: 5 })
    expect(calls).toEqual(payloads.slice(5).map(dispatchJobId))
    expect(await pendingCount()).toBe(0)
    expect(await queuedJobIds()).toHaveLength(10)
  })

  it('relay 2개가 동시에 돌아도 행마다 정확히 한 번만 발행한다(중복 발행 0)', async () => {
    const payloads = await submit(40)
    const calls: string[] = []
    async function drain(relay: PipelineRelayService) {
      while ((await relay.relayBatch()) > 0) {}
    }
    await Promise.all([
      drain(relayWith(countingQueue(calls), 3)),
      drain(relayWith(countingQueue(calls), 3)),
    ])
    expect(calls).toHaveLength(40)
    expect(new Set(calls).size).toBe(40)
    expect(calls.sort()).toEqual(payloads.map(dispatchJobId).sort())
    expect(await pendingCount()).toBe(0)
    expect(await queuedJobIds()).toHaveLength(40)
  })

  // 마지막에 둔다: Redis를 멈췄다가 다시 띄운다
  it('Redis가 멈추면 배치를 롤백해 outbox를 바꾸지 않고, 루프는 살아서 재시도하다 복구 후 발행한다(로그에 접속 정보 없음)', async () => {
    const logs: string[] = []
    const capture: LoggerService = {
      log: (message) => logs.push(String(message)),
      error: (message) => logs.push(String(message)),
      warn: (message) => logs.push(String(message)),
    }
    Logger.overrideLogger(capture)
    const relay = relayWith(queue, 50)
    relay.onApplicationBootstrap()
    try {
      await compose('stop', 'redis')
      const [payload] = await submit(1)

      // 직접 한 배치: 발행 실패 → 롤백(relayed_at 그대로), 정제된 오류
      const failed = relay.relayBatch()
      await expect(failed).rejects.toBeInstanceOf(JobQueueError)
      await expect(failed).rejects.toThrow(SANITIZED_PUBLISH_ERROR_PATTERN)

      // 루프는 여러 주기 동안 실패하면서도 계속 돈다
      await new Promise((resolve) => setTimeout(resolve, 2500))
      expect(relay.running).toBe(true)
      expect(await pendingCount()).toBe(1)
      expect(logs.some((line) => line.startsWith('outbox relay 실패: 큐 발행'))).toBe(true)

      await compose('start', 'redis')
      await vi.waitFor(
        async () => {
          expect(await pendingCount()).toBe(0)
        },
        { timeout: 30_000, interval: 200 },
      )
      expect(await inspectQueue.getJob(`${payload.jobKey}-g1`)).toBeDefined()
      const joined = logs.join('\n')
      expect(joined).not.toContain('redis://')
      expect(joined).not.toContain(`:${redisPort}`)
    } finally {
      await relay.beforeApplicationShutdown()
      Logger.overrideLogger(false)
      Logger.overrideLogger(['log', 'error', 'warn'])
      await compose('up', '-d', '--wait', 'redis')
    }
  }, 60_000)
})

function compose(...args: string[]) {
  return execFileAsync('docker', [...composeArgs, ...args])
}

function videoId(n: number) {
  return `Synth_v${String(n).padStart(3, '0')}-`.slice(0, 11)
}

function outbox() {
  return db.select().from(dispatchOutbox).orderBy(asc(dispatchOutbox.id))
}

async function pendingCount() {
  return (await db.select().from(dispatchOutbox).where(isNull(dispatchOutbox.relayedAt))).length
}

async function queuedJobIds() {
  return (await inspectQueue.getJobs(['waiting', 'delayed', 'prioritized']))
    .map((job) => job.id)
    .sort()
}

function relayWith(port: JobQueuePort, batchSize: number) {
  return new PipelineRelayService(repository, port, { intervalMs: 100, batchSize })
}
