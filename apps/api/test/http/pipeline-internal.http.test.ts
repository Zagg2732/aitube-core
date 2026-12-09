// 워커 내부 API(POST /internal/jobs/:jobKey/claim·heartbeat) HTTP 테스트. 실제 AppModule 배선에서 PipelineRepository와
// 판정 시계(LEASE_CLOCK)만 바꾼다(overrideProvider). 가드·검증 파이프·서비스·판정 규칙은 실제 코드다.
// 실제 PG의 행 잠금·동시성·마이그레이션은 test/db/pipeline-lease.db.test.ts.
import { createHash } from 'node:crypto'
import { claimGrantedSchema, heartbeatResponseSchema } from '@aitube/job-contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { LEASE_CLOCK, type LeaseState } from '../../src/modules/pipeline/domain/lease.js'
import {
  type LockedDecision,
  type LockedJob,
  PipelineRepository,
} from '../../src/modules/pipeline/repository/pipeline.repository.js'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const tokenA = 'A'.repeat(43)
const tokenB = 'B'.repeat(43)
const revokedToken = 'R'.repeat(43)
const workerHashes = new Map([
  [sha256(tokenA), 'worker-a'],
  [sha256(tokenB), 'worker-b'],
])

const jobKey = 'transcribe-Synth_vid-1-large-v3'
const t0 = Date.parse('2026-12-09T00:00:00.000Z')
let nowMs = t0
const clock = { now: () => new Date(nowMs) }

/** 메모리 잡 1건(가짜 저장소). 판정 콜백은 실제 서비스가 넘긴다 */
let row: (LockedJob & { attempt: number }) | null
const queuedRow = (): LockedJob & { attempt: number } => ({
  jobKey,
  kind: 'transcribe',
  videoId: 'Synth_vid-1',
  params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
  state: 'QUEUED',
  generation: 1,
  attempt: 0,
  leaseEpoch: 0,
  leaseTokenHash: null,
  leaseOwner: null,
  leaseExpiresAt: null,
  deadlineAt: null,
})

const repository = {
  findEnabledWorkerId: vi.fn(async (hash: string) => workerHashes.get(hash) ?? null),
  claimJob: vi.fn(async (key: string, decide: (job: LockedJob | null) => unknown) => {
    const current = row && row.jobKey === key ? row : null
    const decision = (await decide(current)) as LockedDecision<
      Pick<LeaseState, 'leaseTokenHash' | 'leaseOwner'> & {
        leaseExpiresAt: Date
        deadlineAt: Date
      },
      unknown
    >
    if ('reject' in decision) return decision
    const updated = {
      ...(current as NonNullable<typeof row>),
      ...decision.write,
      state: 'RUNNING',
      leaseEpoch: (current?.leaseEpoch ?? 0) + 1,
      attempt: (current?.attempt ?? 0) + 1,
    }
    row = updated
    return { claimed: updated }
  }),
  extendLease: vi.fn(async (key: string, decide: (job: LockedJob | null) => unknown) => {
    const current = row && row.jobKey === key ? row : null
    const decision = decide(current) as LockedDecision<{ leaseExpiresAt: Date }, unknown>
    if ('reject' in decision) return decision
    row = { ...(current as NonNullable<typeof row>), leaseExpiresAt: decision.write.leaseExpiresAt }
    return { extended: decision.write }
  }),
}

let app: INestApplication
let baseUrl: string

const post = (path: string, body: unknown, token: string | null = tokenA, extra = {}) =>
  fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...extra,
    },
    body: JSON.stringify(body),
  })
const claim = (body: unknown = { generation: 1 }, token: string | null = tokenA, key = jobKey) =>
  post(`/internal/jobs/${key}/claim`, body, token)
const heartbeat = (body: unknown, token: string | null = tokenA) =>
  post(`/internal/jobs/${jobKey}/heartbeat`, body, token)

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PipelineRepository)
    .useValue(repository)
    .overrideProvider(LEASE_CLOCK)
    .useValue(clock)
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  nowMs = t0
  row = queuedRow()
  vi.clearAllMocks()
})

afterAll(async () => {
  await app.close()
})

describe('워커 인증 가드(WorkerAuthGuard)', () => {
  it.each([
    ['토큰 없음', null],
    ['형식 오류(짧음)', 'short-token'],
    ['미등록 토큰', 'Z'.repeat(43)],
    ['폐기된 워커 토큰', revokedToken],
  ])('%s이면 401·WWW-Authenticate·no-store이고 잡에 손대지 않는다', async (_name, token) => {
    for (const response of [
      await claim({ generation: 1 }, token),
      await heartbeat({ generation: 1, leaseEpoch: 1, leaseToken: tokenA }, token),
    ]) {
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer')
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(repository.claimJob).not.toHaveBeenCalled()
    expect(repository.extendLease).not.toHaveBeenCalled()
  })

  it('Bearer 외 형식(Basic·소문자 bearer)은 토큰을 조회하지 않고 401', async () => {
    for (const authorization of [`Basic ${tokenA}`, `bearer ${tokenA}`, `Bearer ${tokenA} x`]) {
      const response = await fetch(new URL(`/internal/jobs/${jobKey}/claim`, baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization },
        body: '{"generation":1}',
      })
      expect(response.status).toBe(401)
    }
    expect(repository.findEnabledWorkerId).not.toHaveBeenCalled()
  })

  it('클라이언트가 보낸 워커 신원 헤더는 무시하고 토큰으로 찾은 워커가 소유자가 된다', async () => {
    const response = await post(`/internal/jobs/${jobKey}/claim`, { generation: 1 }, tokenB, {
      'x-worker-id': 'worker-a',
    })
    expect(response.status).toBe(200)
    expect(row?.leaseOwner).toBe('worker-b')
  })
})

describe('POST /internal/jobs/:jobKey/claim', () => {
  it('QUEUED면 200 granted: 계약 형태, no-store, epoch·attempt 1, 토큰 원문은 응답에만(저장은 해시)', async () => {
    const response = await claim()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = claimGrantedSchema.parse(await response.json())
    expect(body).toMatchObject({
      jobKey,
      generation: 1,
      leaseEpoch: 1,
      kind: 'transcribe',
      videoId: 'Synth_vid-1',
      params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
      leaseExpiresAt: '2026-12-09T00:01:00.000Z',
      deadlineAt: '2026-12-09T00:30:00.000Z',
    })
    expect(row).toMatchObject({
      state: 'RUNNING',
      attempt: 1,
      leaseOwner: 'worker-a',
      leaseTokenHash: sha256(body.leaseToken),
    })
  })

  it('다른 lease가 유효하면 423 {reason, retryAt}만 주고 attempt를 올리지 않는다', async () => {
    await claim()
    nowMs = t0 + 59_999
    const response = await claim({ generation: 1 }, tokenB)
    expect(response.status).toBe(423)
    expect(await response.json()).toEqual({
      reason: 'lease-active',
      retryAt: '2026-12-09T00:01:00.000Z',
    })
    expect(row).toMatchObject({ attempt: 1, leaseEpoch: 1, leaseOwner: 'worker-a' })
  })

  it('세대가 다르면 409 {reason: superseded}, 잡이 없으면 404 {reason: not-found}', async () => {
    const superseded = await claim({ generation: 2 })
    expect(superseded.status).toBe(409)
    expect(await superseded.json()).toEqual({ reason: 'superseded' })

    const missing = await claim({ generation: 1 }, tokenA, 'transcribe-Missing_v01-large-v3')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ reason: 'not-found' })
    expect(row).toMatchObject({ state: 'QUEUED', attempt: 0, leaseEpoch: 0 })
  })

  it.each([
    [{}],
    [{ generation: 0 }],
    [{ generation: '1' }],
    [{ generation: 1.5 }],
    [{ generation: 2_147_483_648 }],
    [{ generation: 1, workerId: 'worker-b' }],
  ])('본문 형식이 틀리면(%j) 400이고 저장소를 부르지 않는다', async (body) => {
    const response = await claim(body)
    expect(response.status).toBe(400)
    expect(repository.claimJob).not.toHaveBeenCalled()
  })
})

describe('POST /internal/jobs/:jobKey/heartbeat', () => {
  const claimed = async () => claimGrantedSchema.parse(await (await claim()).json())

  it('유효한 lease면 200 {leaseExpiresAt, deadlineAt}: 만료 = now + TTL, 기한은 그대로', async () => {
    const lease = await claimed()
    nowMs = t0 + 20_000
    const response = await heartbeat({ generation: 1, leaseEpoch: 1, leaseToken: lease.leaseToken })
    expect(response.status).toBe(200)
    expect(heartbeatResponseSchema.parse(await response.json())).toEqual({
      leaseExpiresAt: '2026-12-09T00:01:20.000Z',
      deadlineAt: '2026-12-09T00:30:00.000Z',
    })
  })

  it('토큰 변조·다른 워커·epoch 불일치는 모두 409 {reason: lease-lost}만 주고 원인은 응답에 없다', async () => {
    const lease = await claimed()
    const tampered = `${lease.leaseToken.slice(0, -1)}${lease.leaseToken.endsWith('A') ? 'B' : 'A'}`
    const cases = [
      [{ generation: 1, leaseEpoch: 1, leaseToken: tampered }, tokenA],
      [{ generation: 1, leaseEpoch: 1, leaseToken: lease.leaseToken }, tokenB],
      [{ generation: 1, leaseEpoch: 2, leaseToken: lease.leaseToken }, tokenA],
    ] as const
    for (const [body, token] of cases) {
      const response = await heartbeat(body, token)
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ reason: 'lease-lost' })
    }
    expect(row?.leaseExpiresAt).toEqual(new Date(t0 + 60_000))
  })

  it('잡이 없으면 404, 본문 형식이 틀리면 400', async () => {
    row = null
    const missing = await heartbeat({ generation: 1, leaseEpoch: 1, leaseToken: tokenA })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ reason: 'not-found' })
    for (const body of [
      { generation: 1, leaseEpoch: 0, leaseToken: tokenA },
      { generation: 1, leaseEpoch: 1, leaseToken: `${tokenA}=` },
      { generation: 1, leaseEpoch: 1 },
    ]) {
      expect((await heartbeat(body)).status).toBe(400)
    }
  })
})
