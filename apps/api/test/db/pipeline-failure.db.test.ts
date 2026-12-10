// 잡 실패 종료 DB 통합 테스트(claim 시도 상한·fail·운영자 재시도). npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 실제 AppModule을 실제 PG에 붙여 HTTP로 호출하고, 판정 시계(LEASE_CLOCK)만 바꾼다. 판정 분기는 test/unit/pipeline/lease.test.ts·
// failure.test.ts가 망라하고, 여기서는 상한 경계의 저장 결과, fail의 fencing·재전송, 재시도 트랜잭션(outbox)·동시성, 제약만 본다.
// 합성 영상 ID·워커 ID만 쓴다. 매 테스트 전에 pipeline 테이블을 비운다(vitest.db.config.ts에서 파일 순차 실행).
import { type ClaimGranted, claimGrantedSchema, failReceiptSchema } from '@aitube/job-contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import {
  JobRetryError,
  PipelineFailureService,
  PipelineService,
  PipelineWorkerService,
} from '../../src/modules/pipeline/pipeline.service.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 4 })

const t0 = Date.parse('2026-12-10T00:00:00.000Z')
let nowMs = t0
const clock = { now: () => new Date(nowMs) }
/** LEASE_TTL_MS 기본값: 이만큼 지나면 lease가 만료돼 재claim된다 */
const TTL = 60_000

let app: INestApplication
let baseUrl: string
let tokenA: string
let tokenB: string
const jobKey = 'transcribe-Fail_vid-01-large-v3'
const failBody = { kind: 'video-unavailable', stage: 'fetch-video-info' }

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LEASE_CLOCK)
      .useValue(clock)
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
  } finally {
    vi.unstubAllEnvs()
  }
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(async () => {
  nowMs = t0
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  const workers = app.get(PipelineWorkerService)
  tokenA = await workers.registerWorker('worker-a')
  tokenB = await workers.registerWorker('worker-b')
  await app.get(PipelineService).submitJob({ videoId: 'Fail_vid-01', whisperModel: 'large-v3' })
})

afterAll(async () => {
  await app?.close()
  await pool.end()
})

describe('claim 시도 상한(잡당 3회)', () => {
  it('lease 만료 뒤 재claim으로 attempt 2→3은 허용하고, attempt 3에서의 claim은 같은 트랜잭션에서 FAILED로 끝내고 410이다', async () => {
    await granted(tokenA)
    nowMs += TTL
    await granted(tokenB)
    nowMs += TTL
    const third = await granted(tokenA)
    expect(third.leaseEpoch).toBe(3)
    expect(await jobRow()).toMatchObject({ state: 'RUNNING', attempt: 3 })

    nowMs += TTL
    const fourth = await claim(tokenB)
    expect(fourth.status).toBe(410)
    expect(await fourth.json()).toEqual({ reason: 'failed' })
    expect(await jobRow()).toEqual({
      state: 'FAILED',
      generation: 1,
      attempt: 3,
      lease_epoch: 3,
      lease_owner: null,
      lease_token_hash: null,
      lease_expires_at: null,
      deadline_at: null,
      failure_kind: 'attempts-exhausted',
      failure_stage: null,
      failed_at: new Date(nowMs),
    })

    // 이미 FAILED인 잡의 claim은 쓰지 않고 410이다(실패 시각 그대로)
    nowMs += TTL
    expect((await claim(tokenA)).status).toBe(410)
    expect((await jobRow())?.failed_at).toEqual(new Date(t0 + 3 * TTL))
  })
})

describe('fail(영구 실패 기록)', () => {
  it('lease 보유자가 아니면 409이고 잡은 RUNNING 그대로, 보유자면 FAILED·lease 정리·kind·단계·시각을 쓴다', async () => {
    const lease = await granted(tokenA)
    const stale = await fail(tokenB, lease)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({ reason: 'lease-lost' })
    expect(await jobRow()).toMatchObject({ state: 'RUNNING', failure_kind: null })

    nowMs += 1_000
    const response = await fail(tokenA, lease)
    expect(response.status).toBe(200)
    expect(failReceiptSchema.parse(await response.json())).toEqual({
      jobKey,
      generation: 1,
      leaseEpoch: 1,
      ...failBody,
      failedAt: new Date(nowMs).toISOString(),
    })
    expect(await jobRow()).toMatchObject({
      state: 'FAILED',
      attempt: 1,
      lease_owner: null,
      lease_token_hash: null,
      lease_expires_at: null,
      deadline_at: null,
      failure_kind: 'video-unavailable',
      failure_stage: 'fetch-video-info',
      failed_at: new Date(nowMs),
    })
  })

  it('같은 lease의 재전송(응답 유실)은 lease 만료 뒤에도 같은 200 응답이고 다시 쓰지 않으며, 다른 kind는 409다', async () => {
    const lease = await granted(tokenA)
    const first = await (await fail(tokenA, lease)).json()

    nowMs += 2 * TTL
    const again = await fail(tokenA, lease)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(first)
    expect((await jobRow())?.failed_at).toEqual(new Date(t0))

    const other = await fail(tokenA, lease, { kind: 'live-stream', stage: null })
    expect(other.status).toBe(409)
    expect((await jobRow())?.failure_kind).toBe('video-unavailable')
  })
})

describe('운영자 재시도(jobs:retry)', () => {
  it('FAILED 잡을 한 트랜잭션에서 QUEUED·attempt 0·세대+1·실패 기록 삭제·새 세대 outbox 1행으로 되돌리고, 이전 세대 claim은 409·새 세대는 200이다', async () => {
    const lease = await granted(tokenA)
    await fail(tokenA, lease)
    const failure = app.get(PipelineFailureService)
    expect((await failure.listFailedJobs()).map((job) => job.jobKey)).toEqual([jobKey])

    expect(await failure.retryFailedJob(jobKey)).toBe(2)
    expect(await jobRow()).toMatchObject({
      state: 'QUEUED',
      generation: 2,
      attempt: 0,
      failure_kind: null,
      failure_stage: null,
      failed_at: null,
    })
    expect(await outboxRows()).toEqual([
      { generation: 1, relayed: false },
      { generation: 2, relayed: false },
    ])
    expect(await failure.listFailedJobs()).toEqual([])

    expect((await claim(tokenA, 1)).status).toBe(409)
    expect((await claim(tokenA, 2)).status).toBe(200)
  })

  it('FAILED가 아닌 잡·없는 잡은 거절하고 아무것도 쓰지 않으며, 동시 재시도는 한 번만 성공한다', async () => {
    const failure = app.get(PipelineFailureService)
    await expect(failure.retryFailedJob(jobKey)).rejects.toBeInstanceOf(JobRetryError)
    await expect(failure.retryFailedJob('transcribe-None_vid-01-large-v3')).rejects.toBeInstanceOf(
      JobRetryError,
    )
    expect(await outboxRows()).toHaveLength(1)

    const lease = await granted(tokenA)
    await fail(tokenA, lease)
    const results = await Promise.allSettled([
      failure.retryFailedJob(jobKey),
      failure.retryFailedJob(jobKey),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(await jobRow()).toMatchObject({ state: 'QUEUED', generation: 2 })
    expect(await outboxRows()).toHaveLength(2)
  })
})

describe('실패 기록 제약(DB CHECK)', () => {
  it('FAILED인데 실패 kind가 없거나 lease가 남은 행, FAILED가 아닌데 실패 기록이 있는 행, 목록 밖 kind·단계를 거절한다', async () => {
    await granted(tokenA)
    for (const update of [
      "SET state = 'FAILED', lease_token_hash = NULL, lease_owner = NULL, lease_expires_at = NULL, deadline_at = NULL, failed_at = NOW()",
      "SET state = 'FAILED', failure_kind = 'video-unavailable', failed_at = NOW()",
      "SET failure_kind = 'video-unavailable'",
      "SET state = 'FAILED', lease_token_hash = NULL, lease_owner = NULL, lease_expires_at = NULL, deadline_at = NULL, failure_kind = 'tool-missing', failed_at = NOW()",
      "SET state = 'FAILED', lease_token_hash = NULL, lease_owner = NULL, lease_expires_at = NULL, deadline_at = NULL, failure_kind = 'live-stream', failure_stage = 'upload', failed_at = NOW()",
    ]) {
      await expect(
        pool.query(`UPDATE pipeline.jobs ${update} WHERE job_key = $1`, [jobKey]),
      ).rejects.toMatchObject({ code: '23514' })
    }
  })
})

function post(path: string, body: unknown, token: string) {
  return fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

function claim(token: string, generation = 1) {
  return post(`/internal/jobs/${jobKey}/claim`, { generation }, token)
}

function fail(
  token: string,
  lease: Pick<ClaimGranted, 'leaseEpoch' | 'leaseToken'>,
  failure: { kind: string; stage: string | null } = failBody,
) {
  return post(
    `/internal/jobs/${jobKey}/fail`,
    { generation: 1, leaseEpoch: lease.leaseEpoch, leaseToken: lease.leaseToken, ...failure },
    token,
  )
}

/** 200을 기대하는 claim */
async function granted(token: string): Promise<ClaimGranted> {
  const response = await claim(token)
  expect(response.status).toBe(200)
  return claimGrantedSchema.parse(await response.json())
}

async function jobRow() {
  return (
    await pool.query(
      `SELECT state, generation, attempt, lease_epoch, lease_owner, lease_token_hash, lease_expires_at, deadline_at,
              failure_kind, failure_stage, failed_at
       FROM pipeline.jobs WHERE job_key = $1`,
      [jobKey],
    )
  ).rows[0]
}

async function outboxRows() {
  return (
    await pool.query<{ generation: number; relayed: boolean }>(
      'SELECT generation, relayed_at IS NOT NULL AS relayed FROM pipeline.dispatch_outbox WHERE job_key = $1 ORDER BY id',
      [jobKey],
    )
  ).rows
}
