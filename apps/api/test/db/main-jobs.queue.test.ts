// 빌드된 jobs 프로세스(dist/main.js, ROLE=jobs) 통합 테스트(실제 Postgres·Redis). scripts/verify-queue.mjs가 api를 빌드하고
// 격리 Compose(postgres·redis, 임의 포트)에 마이그레이션을 적용한 뒤 실행한다. 합성 영상 ID만 쓴다.
// 프로세스 수준(빌드 산출물 기동, SIGTERM 종료 훅)만 본다. relay 분기는 pipeline-relay.queue.test.ts, reconciler는 pipeline-reconcile.queue.test.ts가 본다.
import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { dispatchJobId, FRESH_QUEUE, transcribeJobKey } from '@aitube/job-contracts'
import { Queue } from 'bullmq'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Redis } from 'ioredis'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
const testRedisUrl = process.env.AITUBE_TEST_REDIS_URL
if (!testDatabaseUrl || !testRedisUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL·AITUBE_TEST_REDIS_URL이 없습니다. 큐 테스트는 npm run verify:queue로 실행하세요.',
  )
}
const distMain = fileURLToPath(new URL('../../dist/main.js', import.meta.url))
const redisPort = new URL(testRedisUrl).port

const pool = new pg.Pool({ connectionString: testDatabaseUrl })
const repository = new PipelineRepository(drizzle(pool))
const inspectRedis = new Redis(testRedisUrl, { maxRetriesPerRequest: 1 })
const inspectQueue = new Queue(FRESH_QUEUE, { connection: inspectRedis })

let child: ChildProcess | undefined
let output = ''

beforeAll(async () => {
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs CASCADE')
  await inspectRedis.flushdb()
})

afterAll(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await once(child, 'exit')
  }
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs CASCADE')
  await inspectQueue.close()
  inspectRedis.disconnect()
  await pool.end()
})

describe('jobs 프로세스(dist/main.js ROLE=jobs)', () => {
  it('제출된 잡을 relay하고, SIGTERM이면 relay·reconciler·큐 연결을 정리한 뒤 끝나며 로그에 접속 정보가 없다', async () => {
    child = spawn(process.execPath, [distMain], {
      env: {
        ...process.env,
        ROLE: 'jobs',
        DATABASE_URL: testDatabaseUrl,
        REDIS_URL: testRedisUrl,
        // 검색 색인 실행기는 닿지 않는 embedder 주소로 주기만 실패한다(이 시험의 대상 아님)
        EMBEDDER_URL: 'http://127.0.0.1:1',
        RELAY_INTERVAL_MS: '200',
        PORT: '',
        HOST: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout?.on('data', appendOutput)
    child.stderr?.on('data', appendOutput)
    const exited = once(child, 'exit')

    const params = { videoId: 'Jobs_proc-1', whisperModel: 'large-v3' }
    const jobKey = transcribeJobKey(params)
    await repository.insertQueuedJob({
      jobKey,
      kind: 'transcribe',
      videoId: params.videoId,
      params,
    })
    await vi.waitFor(
      async () => {
        expect(await inspectQueue.getJob(dispatchJobId({ jobKey, generation: 1 }))).toBeDefined()
      },
      { timeout: 15_000, interval: 200 },
    )
    const relayed = await pool.query(
      'SELECT count(*)::int AS count FROM pipeline.dispatch_outbox WHERE job_key = $1 AND relayed_at IS NOT NULL',
      [jobKey],
    )
    expect(relayed.rows[0].count).toBe(1)

    child.kill('SIGTERM')
    const [code, signal] = await exited
    // Nest 종료 훅은 정리(app.close)를 마친 뒤 같은 신호로 자신을 다시 종료한다(code null, signal SIGTERM)
    expect(code === 0 || signal === 'SIGTERM').toBe(true)
    expect(output).toContain('outbox relay 중지')
    expect(output).toContain('reconciler 중지')
    expect(output).toContain('큐 연결 종료')
    expect(output).not.toContain('redis://')
    expect(output).not.toContain(`:${redisPort}`)
  }, 30_000)
})

function appendOutput(chunk: Buffer) {
  output += chunk
}
