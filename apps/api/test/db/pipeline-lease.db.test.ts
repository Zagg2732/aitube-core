// 워커 claim·heartbeat lease DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 실제 AppModule을 실제 PG에 붙여 HTTP로 호출하고, 판정 시계(LEASE_CLOCK)만 바꾼다. 판정 경계는 test/unit/pipeline/lease.test.ts가 망라하고
// 여기서는 행 잠금·동시성, 저장되는 lease 값, 등록·폐기, 비밀 보관, 제약만 본다.
// 합성 영상 ID·워커 ID만 쓴다. 매 테스트 전에 pipeline 테이블을 비운다(vitest.db.config.ts에서 파일 순차 실행).
import { createHash } from 'node:crypto'
import { type ClaimGranted, claimGrantedSchema } from '@aitube/job-contracts'
import type { INestApplication, LoggerService } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import {
  PipelineService,
  PipelineWorkerService,
  WorkerRegistrationError,
} from '../../src/modules/pipeline/pipeline.service.js'
import {
  type ClaimWrite,
  type LockedJob,
  PipelineRepository,
} from '../../src/modules/pipeline/repository/pipeline.repository.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 6 })
const repository = new PipelineRepository(drizzle(pool))

const t0 = Date.parse('2026-12-09T00:00:00.000Z')
let nowMs = t0
const clock = { now: () => new Date(nowMs) }
const TTL = 60_000
const DEADLINE = 30 * 60_000

/** 서버 로그(거절 세부 원인은 여기에만 있어야 하고 토큰 원문은 없어야 한다) */
const logs: string[] = []
const capture: LoggerService = {
  log: (message: unknown) => logs.push(String(message)),
  warn: (message: unknown) => logs.push(String(message)),
  error: (message: unknown) => logs.push(String(message)),
}

let app: INestApplication
let baseUrl: string
let tokenA: string
let tokenB: string
const jobKey = 'transcribe-Lease_vid-1-large-v3'
/** 테스트에서 발급된 모든 토큰 원문(DB·로그에 없어야 한다) */
const issued: string[] = []

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LEASE_CLOCK)
      .useValue(clock)
      .compile()
    app = moduleRef.createNestApplication({ logger: capture })
  } finally {
    vi.unstubAllEnvs()
  }
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(async () => {
  nowMs = t0
  logs.length = 0
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  const workers = app.get(PipelineWorkerService)
  tokenA = await workers.registerWorker('worker-a')
  tokenB = await workers.registerWorker('worker-b')
  issued.push(tokenA, tokenB)
  await app.get(PipelineService).submitJob({ videoId: 'Lease_vid-1', whisperModel: 'large-v3' })
})

afterAll(async () => {
  await app?.close()
  await pool.end()
})

describe('claim 동시성(행 잠금)', () => {
  it('두 워커가 동시에 claim하면 200 1건·423 1건이고 attempt 1·epoch 1이다', async () => {
    const responses = await Promise.all([claim(tokenA), claim(tokenB)])
    expect(responses.map((response) => response.status).sort()).toEqual([200, 423])
    expect(await jobRow()).toMatchObject({ state: 'RUNNING', attempt: 1, lease_epoch: 1 })
  })

  it('같은 잡에 동시 claim 10건이어도 200은 정확히 1건이고 나머지는 423, attempt·epoch는 1', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) => claim(index % 2 === 0 ? tokenA : tokenB)),
    )
    const statuses = responses.map((response) => response.status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(1)
    expect(statuses.filter((status) => status === 423)).toHaveLength(9)
    expect(await jobRow()).toMatchObject({ attempt: 1, lease_epoch: 1 })
  })

  it('먼저 잠근 claim이 커밋할 때까지 두 번째 claim은 행을 읽지 못하고, 커밋 뒤 RUNNING을 본다(FOR UPDATE)', async () => {
    function write(owner: string): { write: ClaimWrite } {
      return {
        write: {
          leaseTokenHash: 'c'.repeat(64),
          leaseOwner: owner,
          claimedAt: new Date(t0),
          leaseExpiresAt: new Date(t0 + TTL),
          deadlineAt: new Date(t0 + DEADLINE),
        },
      }
    }
    function decideQueued(owner: string, job: LockedJob | null) {
      return job?.state === 'QUEUED' ? write(owner) : { reject: job?.state ?? 'missing' }
    }

    const { promise: gate, resolve: release } = Promise.withResolvers<void>()
    const { promise: locked, resolve: onLocked } = Promise.withResolvers<void>()
    const first = repository.claimJob(jobKey, async (job) => {
      onLocked()
      await gate
      return decideQueued('worker-a', job)
    })
    await locked
    let secondSaw: string | undefined
    const second = repository.claimJob(jobKey, (job) => {
      secondSaw = job?.state
      return decideQueued('worker-b', job)
    })
    try {
      await sleep(300)
      expect(secondSaw).toBeUndefined()
    } finally {
      // 단정이 실패해도 첫 트랜잭션을 끝내 다음 테스트의 TRUNCATE가 막히지 않게 한다
      release()
      await Promise.allSettled([first, second])
    }

    expect(await first).toHaveProperty('claimed.leaseEpoch', 1)
    expect(await second).toEqual({ reject: 'RUNNING' })
    expect(secondSaw).toBe('RUNNING')
    expect(await jobRow()).toMatchObject({ attempt: 1, lease_epoch: 1, lease_owner: 'worker-a' })
  })
})

describe('재claim·heartbeat 저장', () => {
  it('lease가 만료되면 다른 워커가 같은 세대를 다시 받아 epoch 2·attempt 2·소유자로 저장되고, 이전 lease의 heartbeat는 409다', async () => {
    const leaseA = await granted(tokenA)
    nowMs = t0 + TTL
    const leaseB = await granted(tokenB)
    expect(leaseB).toMatchObject({ generation: 1, leaseEpoch: 2 })
    expect(await jobRow()).toMatchObject({
      state: 'RUNNING',
      attempt: 2,
      lease_epoch: 2,
      lease_owner: 'worker-b',
      lease_token_hash: sha256(leaseB.leaseToken),
    })

    const stale = await heartbeat(tokenA, leaseA)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({ reason: 'lease-lost' })
    expect((await heartbeat(tokenB, leaseB)).status).toBe(200)
  })

  it('heartbeat는 연장한 만료를 저장하고, 절대 기한 근처에서는 기한까지만 늘린다', async () => {
    const lease = await granted(tokenA)
    nowMs = t0 + TTL - 1
    expect((await heartbeat(tokenA, lease)).status).toBe(200)
    expect((await jobRow())?.lease_expires_at).toEqual(new Date(t0 + 2 * TTL - 1))

    for (nowMs = t0 + 50_000; nowMs < t0 + DEADLINE; nowMs += 50_000) {
      expect((await heartbeat(tokenA, lease)).status).toBe(200)
    }
    expect((await jobRow())?.lease_expires_at).toEqual(new Date(t0 + DEADLINE))
  })
})

describe('토큰·워커 검증과 비밀 보관', () => {
  it('워커를 폐기하면 그 토큰의 claim·heartbeat는 401이다', async () => {
    const lease = await granted(tokenA)
    await app.get(PipelineWorkerService).revokeWorker('worker-a')
    expect((await heartbeat(tokenA, lease)).status).toBe(401)
    expect((await claim(tokenA)).status).toBe(401)
  })

  it('같은 ID 재등록은 폐기된 ID여도 거절하고, 폐기는 행을 남긴 채 비활성·폐기 시각을 쓰며, 재폐기는 거절한다', async () => {
    const workers = app.get(PipelineWorkerService)
    await expect(workers.registerWorker('worker-a')).rejects.toThrow(WorkerRegistrationError)

    await workers.revokeWorker('worker-a')
    const revoked = await pool.query(
      'SELECT enabled, revoked_at FROM pipeline.workers WHERE worker_id = $1',
      ['worker-a'],
    )
    expect(revoked.rows).toEqual([{ enabled: false, revoked_at: new Date(t0) }])

    await expect(workers.revokeWorker('worker-a')).rejects.toThrow(WorkerRegistrationError)
    await expect(workers.registerWorker('worker-a')).rejects.toThrow(WorkerRegistrationError)
  })

  it('DB에는 워커·lease 토큰의 SHA-256만 있고 원문은 어떤 행·로그에도 없다', async () => {
    const lease = await granted(tokenA)
    await heartbeat(tokenA, lease)
    await heartbeat(tokenB, lease)

    const workers = await pool.query<{ worker_id: string; token_hash: string }>(
      'SELECT worker_id, token_hash FROM pipeline.workers ORDER BY worker_id',
    )
    expect(workers.rows).toEqual([
      { worker_id: 'worker-a', token_hash: sha256(tokenA) },
      { worker_id: 'worker-b', token_hash: sha256(tokenB) },
    ])
    expect((await jobRow())?.lease_token_hash).toBe(sha256(lease.leaseToken))

    const dump = (
      await pool.query<{ row: string }>(
        `SELECT row_to_json(w)::text AS row FROM pipeline.workers w
         UNION ALL SELECT row_to_json(j)::text FROM pipeline.jobs j
         UNION ALL SELECT row_to_json(o)::text FROM pipeline.dispatch_outbox o`,
      )
    ).rows
      .map(({ row }) => row)
      .join('\n')
    const serverLog = logs.join('\n')
    for (const token of issued) {
      expect(dump).not.toContain(token)
      expect(serverLog).not.toContain(token)
    }
    expect(serverLog).toContain('claim 승인: job=transcribe-Lease_vid-1-large-v3 worker=worker-a')
  })

  it('RUNNING 행에서 lease 정보를 지우는 쓰기는 DB CHECK가 거절한다', async () => {
    await granted(tokenA)
    await expect(
      pool.query('UPDATE pipeline.jobs SET lease_owner = NULL WHERE job_key = $1', [jobKey]),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      pool.query("UPDATE pipeline.workers SET token_hash = 'plain-token' WHERE worker_id = $1", [
        'worker-a',
      ]),
    ).rejects.toMatchObject({ code: '23514' })
  })
})

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function post(path: string, body: unknown, token: string) {
  return fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

function claim(token: string) {
  return post(`/internal/jobs/${jobKey}/claim`, { generation: 1 }, token)
}

function heartbeat(token: string, lease: Pick<ClaimGranted, 'leaseEpoch' | 'leaseToken'>) {
  return post(
    `/internal/jobs/${jobKey}/heartbeat`,
    { generation: 1, leaseEpoch: lease.leaseEpoch, leaseToken: lease.leaseToken },
    token,
  )
}

/** 200을 기대하는 claim: 응답을 계약으로 검증하고 토큰 원문을 기록한다 */
async function granted(token: string): Promise<ClaimGranted> {
  const response = await claim(token)
  expect(response.status).toBe(200)
  const body = claimGrantedSchema.parse(await response.json())
  issued.push(body.leaseToken)
  return body
}

async function jobRow() {
  return (
    await pool.query<{
      state: string
      attempt: number
      lease_epoch: number
      lease_owner: string | null
      lease_token_hash: string | null
      lease_expires_at: Date | null
      deadline_at: Date | null
    }>(
      'SELECT state, attempt, lease_epoch, lease_owner, lease_token_hash, lease_expires_at, deadline_at FROM pipeline.jobs WHERE job_key = $1',
      [jobKey],
    )
  ).rows[0]
}
