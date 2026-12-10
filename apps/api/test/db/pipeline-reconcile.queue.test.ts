// reconciler 통합 테스트(실제 Postgres·Redis). npm run verify:queue(scripts/verify-queue.mjs)가 격리 Compose(postgres·redis, 임의 포트)를 띄우고
// 마이그레이션을 적용한 뒤 실행한다. 실제 BullMQ 상태로 고아를 판정하고, 복구한 새 세대를 실제 relay가 발행하는 흐름만 본다.
// 워커 처리는 BullMQ 수동 처리(getNextJob → claim·complete Service → moveTo…)로 대신한다(워커 앱 소비는 apps/worker 큐 시험이 본다).
// 판정 분기는 test/unit/pipeline/reconcile.test.ts, 조건부 UPDATE 경합은 pipeline-reconcile.db.test.ts가 본다.
// 합성 영상 ID·워커 ID만 쓴다. 매 테스트 전에 pipeline 테이블과 Redis DB를 비운다(Redis 데이터 유실은 flushdb로 재현한다).
import {
  type DispatchPayload,
  dispatchJobId,
  FRESH_QUEUE,
  ORPHAN_EXHAUSTED_FAILURE_KIND,
  resultDigest,
} from '@aitube/job-contracts'
import { Test, type TestingModule } from '@nestjs/testing'
import { type Job, Queue, Worker } from 'bullmq'
import { Redis } from 'ioredis'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { BullMqJobQueue } from '../../src/modules/pipeline/client/job-queue.client.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import {
  PipelineCompletionService,
  PipelineLeaseService,
  PipelineReconcilerService,
  PipelineRelayService,
  PipelineService,
  PipelineWorkerService,
} from '../../src/modules/pipeline/pipeline.service.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
const testRedisUrl = process.env.AITUBE_TEST_REDIS_URL
if (!testDatabaseUrl || !testRedisUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL·AITUBE_TEST_REDIS_URL이 없습니다. 큐 테스트는 npm run verify:queue로 실행하세요.',
  )
}

const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 4 })
const queue = new BullMqJobQueue({ url: testRedisUrl, commandTimeoutMs: 1000 })
// 검사·수동 처리용 연결(발행·조회 경로와 별개)
const inspectRedis = new Redis(testRedisUrl, { maxRetriesPerRequest: null })
const inspectQueue = new Queue(FRESH_QUEUE, { connection: inspectRedis })
const consumer = new Worker(FRESH_QUEUE, null, { connection: inspectRedis, autorun: false })
const CONSUMER_TOKEN = 'reconcile-test-consumer'

// 제출은 updated_at을 DB 시각(NOW())으로 쓰므로 시험 시계는 매 테스트 실제 시각에서 시작해 앞으로만 돌린다
let nowMs = Date.now()
const clock = { now: () => new Date(nowMs) }
/** 시험의 고아 기준 시간(RECONCILE_STALE_AFTER_MS 최솟값) */
const STALE = 60_000
/** 제출(DB NOW()) 뒤 시험 시계를 돌릴 때 두는 여유 */
const MARGIN = 1000
const WORKER = 'worker-a'

let moduleRef: TestingModule
let repository: PipelineRepository
let relay: PipelineRelayService
let reconciler: PipelineReconcilerService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LEASE_CLOCK)
      .useValue(clock)
      .compile()
  } finally {
    vi.unstubAllEnvs()
  }
  repository = moduleRef.get(PipelineRepository, { strict: false })
  relay = new PipelineRelayService(repository, queue, { intervalMs: 1000, batchSize: 50 })
  reconciler = new PipelineReconcilerService(
    repository,
    queue,
    { intervalMs: 1000, staleAfterMs: STALE },
    clock,
  )
})

beforeEach(async () => {
  nowMs = Date.now()
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await inspectRedis.flushdb()
  await moduleRef.get(PipelineWorkerService).registerWorker(WORKER)
})

afterAll(async () => {
  await consumer.close()
  await queue.onApplicationShutdown()
  await inspectQueue.close()
  inspectRedis.disconnect()
  await moduleRef?.close()
  await pool.end()
})

describe('reconciler(실제 PG·Redis)', () => {
  it('BullMQ 기록이 사라진 잡은 새 세대로 다시 발행되고, 워커가 그 세대를 처리하면 리비전은 1개다', async () => {
    const jobKey = await submit('Recon_q-a01')
    await relay.relayBatch()
    await inspectRedis.flushdb() // Redis 데이터 유실

    nowMs += STALE + MARGIN
    expect(await reconciler.reconcileOrphanJobs()).toEqual({ requeued: 1, failed: 0 })
    expect(await jobRow(jobKey)).toMatchObject({ state: 'QUEUED', generation: 2 })
    // 발행은 relay가 한다(reconciler는 큐에 넣지 않는다)
    expect(await inspectQueue.getJobState(dispatchJobId({ jobKey, generation: 2 }))).toBe('unknown')
    await relay.relayBatch()

    const job = await takeNextJob()
    expect(job.id).toBe(dispatchJobId({ jobKey, generation: 2 }))
    await processJob(job)
    expect(await jobRow(jobKey)).toMatchObject({ state: 'COMPLETED', generation: 2 })
    const revisions = await pool.query(
      'SELECT generation FROM pipeline.transcript_revisions WHERE job_key = $1',
      [jobKey],
    )
    expect(revisions.rows).toEqual([{ generation: 2 }])

    // 끝난 잡은 다음 주기에도 건드리지 않는다
    nowMs += STALE + MARGIN
    expect(await reconciler.reconcileOrphanJobs()).toEqual({ requeued: 0, failed: 0 })
  })

  it('BullMQ에 failed로 끝난 세대(미룸 쓰기 실패)는 새 세대로 복구하고, waiting·delayed 세대는 건드리지 않는다', async () => {
    const failedKey = await submit('Recon_q-f01')
    const delayedKey = await submit('Recon_q-d01')
    const waitingKey = await submit('Recon_q-w01')
    await relay.relayBatch()
    const failedJob = await takeNextJob()
    await failedJob.moveToFailed(new Error('synthetic delay write failure'), CONSUMER_TOKEN, false)
    const delayedJob = await takeNextJob()
    await delayedJob.moveToDelayed(Date.now() + 60 * 60_000, CONSUMER_TOKEN)

    nowMs += STALE + MARGIN
    expect(await reconciler.reconcileOrphanJobs()).toEqual({ requeued: 1, failed: 0 })
    expect(await jobRow(failedKey)).toMatchObject({ state: 'QUEUED', generation: 2 })
    expect(await pendingOutbox()).toEqual([{ job_key: failedKey, generation: 2 }])
    for (const [jobKey, state] of [
      [delayedKey, 'delayed'],
      [waitingKey, 'waiting'],
    ]) {
      expect(await jobRow(jobKey)).toMatchObject({ state: 'QUEUED', generation: 1 })
      expect(await inspectQueue.getJobState(dispatchJobId({ jobKey, generation: 1 }))).toBe(state)
    }
  })

  it('복구를 거듭해 세대 8에 닿은 고아는 더 올리지 않고 FAILED(orphan-exhausted)로 끝낸다', async () => {
    const jobKey = await submit('Recon_q-g01')
    for (let generation = 1; generation < 8; generation += 1) {
      await relay.relayBatch()
      await inspectRedis.flushdb()
      nowMs += STALE + MARGIN
      expect(await reconciler.reconcileOrphanJobs()).toEqual({ requeued: 1, failed: 0 })
    }
    await relay.relayBatch()
    await inspectRedis.flushdb()
    nowMs += STALE + MARGIN

    expect(await reconciler.reconcileOrphanJobs()).toEqual({ requeued: 0, failed: 1 })
    expect(await jobRow(jobKey)).toMatchObject({
      state: 'FAILED',
      generation: 8,
      failure_kind: ORPHAN_EXHAUSTED_FAILURE_KIND,
    })
    expect(await pendingOutbox()).toEqual([])
  }, 30_000)
})

/** 전사 잡을 제출하고 job_key를 돌려준다 */
async function submit(videoId: string): Promise<string> {
  const { jobKey } = await moduleRef
    .get(PipelineService)
    .submitJob({ videoId, whisperModel: 'large-v3' })
  return jobKey
}

/** 대기 중인 다음 BullMQ 잡을 수동 처리용으로 받는다(active) */
async function takeNextJob(): Promise<Job<DispatchPayload>> {
  const job = await consumer.getNextJob(CONSUMER_TOKEN, { block: false })
  expect(job).toBeDefined()
  return job as Job<DispatchPayload>
}

/** 워커 처리: claim → 합성 전사 complete → BullMQ ACK */
async function processJob(job: Job<DispatchPayload>): Promise<void> {
  const { jobKey, generation } = job.data
  const lease = await moduleRef.get(PipelineLeaseService).claimJob(WORKER, jobKey, { generation })
  const result = {
    source: 'whisper',
    model: 'large-v3',
    language: 'ko',
    segments: [{ start: 0, end: 1.5, text: '합성 문장 0' }],
  }
  await moduleRef.get(PipelineCompletionService).completeJob(WORKER, jobKey, {
    generation,
    leaseEpoch: lease.leaseEpoch,
    leaseToken: lease.leaseToken,
    digest: resultDigest(result),
    result,
  })
  await job.moveToCompleted(null, CONSUMER_TOKEN, false)
}

async function jobRow(jobKey: string) {
  return (
    await pool.query(
      'SELECT state, generation, failure_kind FROM pipeline.jobs WHERE job_key = $1',
      [jobKey],
    )
  ).rows[0]
}

async function pendingOutbox() {
  return (
    await pool.query(
      'SELECT job_key, generation FROM pipeline.dispatch_outbox WHERE relayed_at IS NULL ORDER BY id',
    )
  ).rows
}
