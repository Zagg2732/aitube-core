// 워커 claim·heartbeat lease fencing DB 통합 테스트(Ticket 14). npm run verify:db·verify:14가 임시 Postgres에 마이그레이션(0005 포함)을
// 적용한 뒤 실행한다. 실제 AppModule을 실제 PG에 붙여 HTTP로 호출하고, 판정 시계(LEASE_CLOCK)만 바꿔 만료 경계를 재현한다.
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

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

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

const post = (path: string, body: unknown, token: string) =>
  fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
const claim = (token: string, generation = 1, key = jobKey) =>
  post(`/internal/jobs/${key}/claim`, { generation }, token)
const heartbeat = (token: string, lease: Pick<ClaimGranted, 'leaseEpoch' | 'leaseToken'>) =>
  post(
    `/internal/jobs/${jobKey}/heartbeat`,
    { generation: 1, leaseEpoch: lease.leaseEpoch, leaseToken: lease.leaseToken },
    token,
  )
/** 200을 기대하는 claim: 응답을 계약으로 검증하고 토큰 원문을 기록한다 */
const granted = async (token: string): Promise<ClaimGranted> => {
  const response = await claim(token)
  expect(response.status).toBe(200)
  const body = claimGrantedSchema.parse(await response.json())
  issued.push(body.leaseToken)
  return body
}
const jobRow = async () =>
  (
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
    const write = (owner: string): { write: ClaimWrite } => ({
      write: {
        leaseTokenHash: 'c'.repeat(64),
        leaseOwner: owner,
        claimedAt: new Date(t0),
        leaseExpiresAt: new Date(t0 + TTL),
        deadlineAt: new Date(t0 + DEADLINE),
      },
    })
    const decideQueued = (owner: string) => (job: LockedJob | null) =>
      job?.state === 'QUEUED' ? write(owner) : { reject: job?.state ?? 'missing' }

    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let onLocked = () => {}
    const locked = new Promise<void>((resolve) => {
      onLocked = resolve
    })
    const first = repository.claimJob(jobKey, async (job) => {
      onLocked()
      await gate
      return decideQueued('worker-a')(job)
    })
    await locked
    let secondSaw: string | undefined
    const second = repository.claimJob(jobKey, (job) => {
      secondSaw = job?.state
      return decideQueued('worker-b')(job)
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

describe('lease 만료와 재claim(같은 세대)', () => {
  it('만료 직전 다른 워커 claim은 423(attempt 그대로), 만료 시각과 같아지면 200(epoch 2·attempt 2)이고 이전 워커 heartbeat는 409', async () => {
    const leaseA = await granted(tokenA)
    expect(leaseA).toMatchObject({ leaseEpoch: 1, leaseExpiresAt: '2026-12-09T00:01:00.000Z' })

    nowMs = t0 + TTL - 1
    const early = await claim(tokenB)
    expect(early.status).toBe(423)
    expect(await early.json()).toEqual({
      reason: 'lease-active',
      retryAt: '2026-12-09T00:01:00.000Z',
    })
    expect(await jobRow()).toMatchObject({ attempt: 1, lease_epoch: 1 })

    nowMs = t0 + TTL
    const leaseB = await granted(tokenB)
    expect(leaseB).toMatchObject({ generation: 1, leaseEpoch: 2 })
    expect(await jobRow()).toMatchObject({
      state: 'RUNNING',
      attempt: 2,
      lease_epoch: 2,
      lease_owner: 'worker-b',
    })

    const stale = await heartbeat(tokenA, leaseA)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({ reason: 'lease-lost' })
    expect((await heartbeat(tokenB, leaseB)).status).toBe(200)
  })

  it('같은 워커가 재claim하면 이전 epoch로는(새 토큰이어도) heartbeat할 수 없다', async () => {
    const first = await granted(tokenA)
    nowMs = t0 + TTL
    const second = await granted(tokenA)
    expect(second.leaseEpoch).toBe(2)

    for (const lease of [
      { leaseEpoch: 1, leaseToken: second.leaseToken },
      { leaseEpoch: 2, leaseToken: first.leaseToken },
    ]) {
      const response = await heartbeat(tokenA, lease)
      expect(response.status).toBe(409)
    }
    expect((await heartbeat(tokenA, second)).status).toBe(200)
    expect(logs.join('\n')).toContain('불일치=epoch')
    expect(logs.join('\n')).toContain('불일치=token')
  })

  it('heartbeat는 만료 직전이면 now + TTL로 연장하고, 만료 시각과 같으면 409다', async () => {
    const lease = await granted(tokenA)
    nowMs = t0 + TTL - 1
    const extended = await heartbeat(tokenA, lease)
    expect(extended.status).toBe(200)
    expect(await extended.json()).toEqual({
      leaseExpiresAt: new Date(t0 + 2 * TTL - 1).toISOString(),
      deadlineAt: '2026-12-09T00:30:00.000Z',
    })

    nowMs = t0 + 2 * TTL - 1
    expect((await heartbeat(tokenA, lease)).status).toBe(409)
    expect(logs.join('\n')).toContain('불일치=lease-expired')
  })
})

describe('절대 기한', () => {
  it('heartbeat를 계속해도 만료는 기한을 넘지 않고, 기한 시각부터 heartbeat 409·다른 워커 재claim 200', async () => {
    const lease = await granted(tokenA)
    for (nowMs = t0 + 50_000; nowMs < t0 + DEADLINE; nowMs += 50_000) {
      const response = await heartbeat(tokenA, lease)
      expect(response.status).toBe(200)
      const body = (await response.json()) as { leaseExpiresAt: string }
      expect(Date.parse(body.leaseExpiresAt)).toBe(Math.min(nowMs + TTL, t0 + DEADLINE))
    }
    expect((await jobRow())?.lease_expires_at).toEqual(new Date(t0 + DEADLINE))

    nowMs = t0 + DEADLINE - 1
    expect((await heartbeat(tokenA, lease)).status).toBe(200)
    expect((await jobRow())?.lease_expires_at).toEqual(new Date(t0 + DEADLINE))

    nowMs = t0 + DEADLINE
    expect((await heartbeat(tokenA, lease)).status).toBe(409)
    expect(logs.join('\n')).toMatch(/불일치=lease-expired,deadline/)

    const next = await granted(tokenB)
    expect(next).toMatchObject({
      leaseEpoch: 2,
      deadlineAt: new Date(t0 + 2 * DEADLINE).toISOString(),
    })
  })
})

describe('세대·잡 없음·attempt', () => {
  it('이전 세대 claim은 409 superseded, 없는 잡은 404이고 둘 다 attempt·epoch를 올리지 않는다', async () => {
    await pool.query('UPDATE pipeline.jobs SET generation = 2 WHERE job_key = $1', [jobKey])
    const stale = await claim(tokenA, 1)
    expect(stale.status).toBe(409)
    expect(await stale.json()).toEqual({ reason: 'superseded' })

    const missing = await claim(tokenA, 1, 'transcribe-Missing_v01-large-v3')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ reason: 'not-found' })
    expect(await jobRow()).toMatchObject({ state: 'QUEUED', attempt: 0, lease_epoch: 0 })

    const current = await claim(tokenA, 2)
    expect(current.status).toBe(200)
    expect(await jobRow()).toMatchObject({ attempt: 1, lease_epoch: 1 })
  })

  it('attempt는 200에서만 오른다: 423 여러 번 뒤에도 attempt 1', async () => {
    await granted(tokenA)
    for (let index = 0; index < 3; index += 1) {
      nowMs = t0 + index * 10_000
      expect((await claim(tokenB)).status).toBe(423)
    }
    expect(await jobRow()).toMatchObject({ attempt: 1, lease_epoch: 1 })
  })
})

describe('토큰·워커 검증과 비밀 보관', () => {
  it('토큰 변조·다른 워커의 lease 사용은 409, 폐기된 워커는 401이다', async () => {
    const lease = await granted(tokenA)
    const tampered = `${lease.leaseToken.slice(0, -1)}${lease.leaseToken.endsWith('A') ? 'B' : 'A'}`

    expect((await heartbeat(tokenA, { ...lease, leaseToken: tampered })).status).toBe(409)
    const foreign = await heartbeat(tokenB, lease)
    expect(foreign.status).toBe(409)
    expect(await foreign.json()).toEqual({ reason: 'lease-lost' })
    expect(logs.join('\n')).toContain('worker=worker-b epoch=1 불일치=owner')

    await app.get(PipelineWorkerService).revokeWorker('worker-a')
    const revoked = await heartbeat(tokenA, lease)
    expect(revoked.status).toBe(401)
    expect((await claim(tokenA)).status).toBe(401)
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
