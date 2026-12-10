// 워커 내부 API(POST /internal/jobs/:jobKey/claim·heartbeat·fail) HTTP 배선 테스트. 실제 AppModule 배선에서 PipelineRepository와
// 판정 시계(LEASE_CLOCK)만 바꾼다(overrideProvider). 가짜 저장소는 테스트가 정한 잡 행으로 판정 콜백을 부를 뿐 상태를 바꾸지 않는다.
// 판정 분기는 test/unit/pipeline/lease.test.ts·failure.test.ts, 행 잠금·동시성·저장은 test/db/pipeline-lease.db.test.ts·
// pipeline-failure.db.test.ts.
import { createHash } from 'node:crypto'
import {
  claimGrantedSchema,
  failReceiptSchema,
  heartbeatResponseSchema,
} from '@aitube/job-contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import type {
  ClaimDecision,
  ClaimWrite,
  FailDecision,
  FailureLockedJob,
  JobFailureWrite,
  LeaseExtension,
  LockedDecision,
  LockedJob,
} from '../../src/modules/pipeline/repository/pipeline.repository.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'

type Decider<D> = (job: LockedJob | null) => D | Promise<D>

const tokenA = 'A'.repeat(43)
const tokenB = 'B'.repeat(43)
const leaseToken = `${'L'.repeat(42)}x`
const jobKey = 'transcribe-Synth_vid-1-large-v3'
const t0 = Date.parse('2026-12-09T00:00:00.000Z')

/** 판정 콜백에 넘길 잡 행(테스트마다 정한다) */
let lockedRow: LockedJob | null
/** 마지막 claim 승인 때 서비스가 쓰려던 값 */
let claimWrite: ClaimWrite | undefined
/** 마지막으로 서비스가 잡을 FAILED로 끝내려던 값(claim 상한·fail) */
let failureWrite: JobFailureWrite | undefined

const repository = {
  findEnabledWorkerId: vi.fn(async (hash: string) => {
    if (hash === sha256(tokenA)) return 'worker-a'
    return hash === sha256(tokenB) ? 'worker-b' : null
  }),
  claimJob: vi.fn(async (_key: string, decide: Decider<ClaimDecision<unknown>>) => {
    const decision = await decide(lockedRow)
    if ('fail' in decision) {
      failureWrite = decision.fail
      return { reject: decision.reject }
    }
    if ('reject' in decision) return decision
    claimWrite = decision.write
    const job = lockedRow as LockedJob
    return {
      claimed: {
        ...job,
        attempt: 1,
        leaseEpoch: job.leaseEpoch + 1,
        leaseExpiresAt: decision.write.leaseExpiresAt,
        deadlineAt: decision.write.deadlineAt,
      },
    }
  }),
  extendLease: vi.fn(
    async (_key: string, decide: Decider<LockedDecision<LeaseExtension, unknown>>) => {
      const decision = await decide(lockedRow)
      return 'reject' in decision ? decision : { extended: decision.write }
    },
  ),
  failJob: vi.fn(
    async (_key: string, decide: (job: FailureLockedJob | null) => FailDecision<unknown>) => {
      const job = lockedRow && {
        ...lockedRow,
        failureKind: null,
        failureStage: null,
        failedAt: null,
      }
      const decision = decide(job)
      if (!('write' in decision)) return decision
      failureWrite = decision.write
      const { write } = decision
      const failed = {
        jobKey,
        generation: 1,
        leaseEpoch: 1,
        failureKind: write.failureKind,
        failureStage: write.failureStage,
        failedAt: write.at,
      }
      return { failed, created: true }
    },
  ),
}

let app: INestApplication
let baseUrl: string

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PipelineRepository)
    .useValue(repository)
    .overrideProvider(LEASE_CLOCK)
    .useValue({ now: () => new Date(t0) })
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  lockedRow = queuedRow()
  claimWrite = undefined
  failureWrite = undefined
  vi.clearAllMocks()
})

afterAll(async () => {
  await app.close()
})

describe('워커 인증 가드(WorkerAuthGuard)', () => {
  it.each([
    ['토큰 없음', null],
    ['형식 오류(짧음)', 'short-token'],
    ['미등록·폐기 토큰', 'Z'.repeat(43)],
  ])('%s이면 401·WWW-Authenticate·no-store이고 잡에 손대지 않는다', async (_name, token) => {
    for (const response of [
      await claim({ generation: 1 }, token),
      await heartbeat({ generation: 1, leaseEpoch: 1, leaseToken }, token),
      await fail(failBody(), token),
    ]) {
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer')
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(repository.claimJob).not.toHaveBeenCalled()
    expect(repository.extendLease).not.toHaveBeenCalled()
    expect(repository.failJob).not.toHaveBeenCalled()
  })

  it('Bearer 외 형식(Basic·소문자 bearer·뒤에 덧붙은 값)은 토큰을 조회하지 않고 401', async () => {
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
    const response = await claim({ generation: 1 }, tokenB, { 'x-worker-id': 'worker-a' })
    expect(response.status).toBe(200)
    expect(claimWrite?.leaseOwner).toBe('worker-b')
  })
})

describe('POST /internal/jobs/:jobKey/claim', () => {
  it('QUEUED면 200 granted: 계약 형태, no-store, 토큰 원문은 응답에만(저장 값은 해시)', async () => {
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
    expect(claimWrite).toMatchObject({
      leaseOwner: 'worker-a',
      leaseTokenHash: sha256(body.leaseToken),
    })
  })

  it('다른 lease가 유효하면 423 {reason, retryAt}만 준다', async () => {
    lockedRow = runningRow()
    const response = await claim({ generation: 1 }, tokenB)
    expect(response.status).toBe(423)
    expect(await response.json()).toEqual({
      reason: 'lease-active',
      retryAt: '2026-12-09T00:01:00.000Z',
    })
  })

  it('claim 시도 상한이면 잡을 FAILED(attempts-exhausted)로 끝내고 410 {reason: failed}만 준다', async () => {
    lockedRow = { ...runningRow(), attempt: 3, leaseExpiresAt: new Date(t0) }
    const response = await claim()
    expect(response.status).toBe(410)
    expect(await response.json()).toEqual({ reason: 'failed' })
    expect(failureWrite).toEqual({
      failureKind: 'attempts-exhausted',
      failureStage: null,
      at: new Date(t0),
    })
  })

  it.each([
    [{ generation: 0 }],
    [{ generation: 2_147_483_648 }],
    [{ generation: 1, workerId: 'worker-b' }],
  ])('본문 형식이 틀리면(%j) 400이고 저장소를 부르지 않는다', async (body) => {
    expect((await claim(body)).status).toBe(400)
    expect(repository.claimJob).not.toHaveBeenCalled()
  })
})

describe('POST /internal/jobs/:jobKey/heartbeat', () => {
  it('유효한 lease면 200 {leaseExpiresAt, deadlineAt}', async () => {
    lockedRow = runningRow()
    const response = await heartbeat({ generation: 1, leaseEpoch: 1, leaseToken })
    expect(response.status).toBe(200)
    expect(heartbeatResponseSchema.parse(await response.json())).toEqual({
      leaseExpiresAt: '2026-12-09T00:01:00.000Z',
      deadlineAt: '2026-12-09T00:30:00.000Z',
    })
  })

  it('lease를 잃으면 409 {reason: lease-lost}만 주고 원인은 응답에 없다', async () => {
    lockedRow = runningRow()
    const response = await heartbeat({ generation: 1, leaseEpoch: 1, leaseToken: tokenB })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'lease-lost' })
  })

  it('leaseToken 형식이 틀리면 400이고 저장소를 부르지 않는다', async () => {
    const response = await heartbeat({ generation: 1, leaseEpoch: 1, leaseToken: `${tokenA}=` })
    expect(response.status).toBe(400)
    expect(repository.extendLease).not.toHaveBeenCalled()
  })
})

describe('POST /internal/jobs/:jobKey/fail', () => {
  it('lease 보유자의 영구 실패는 200 기록 응답(계약 형태, no-store)이고 kind·단계·서버 시각을 쓴다', async () => {
    lockedRow = runningRow()
    const response = await fail(failBody())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(failReceiptSchema.parse(await response.json())).toEqual({
      jobKey,
      generation: 1,
      leaseEpoch: 1,
      kind: 'video-unavailable',
      stage: 'fetch-video-info',
      failedAt: '2026-12-09T00:00:00.000Z',
    })
    expect(failureWrite).toEqual({
      failureKind: 'video-unavailable',
      failureStage: 'fetch-video-info',
      at: new Date(t0),
    })
  })

  it('lease를 잃으면 409 {reason: lease-lost}만 준다', async () => {
    lockedRow = runningRow()
    const response = await fail(failBody(), tokenB)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'lease-lost' })
    expect(failureWrite).toBeUndefined()
  })

  it.each([
    ['재시도 대상 kind', { ...failBody(), kind: 'transcription-failed' }],
    ['단계 생략(없음은 null)', { ...failBody(), stage: undefined }],
    ['오류 원문 필드', { ...failBody(), message: '도구 stderr' }],
  ])('본문이 계약과 다르면(%s) 400이고 저장소를 부르지 않는다', async (_name, body) => {
    expect((await fail(body)).status).toBe(400)
    expect(repository.failJob).not.toHaveBeenCalled()
  })
})

function queuedRow(): LockedJob {
  return {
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
  }
}

/** worker-a가 leaseToken으로 잡은 유효한 lease(epoch 1, 만료 t0 + 60초) */
function runningRow(): LockedJob {
  return {
    ...queuedRow(),
    state: 'RUNNING',
    leaseEpoch: 1,
    leaseTokenHash: sha256(leaseToken),
    leaseOwner: 'worker-a',
    leaseExpiresAt: new Date(t0 + 60_000),
    deadlineAt: new Date(t0 + 1_800_000),
  }
}

function post(path: string, body: unknown, token: string | null, extraHeaders = {}) {
  return fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  })
}

function claim(
  body: unknown = { generation: 1 },
  token: string | null = tokenA,
  extraHeaders = {},
) {
  return post(`/internal/jobs/${jobKey}/claim`, body, token, extraHeaders)
}

function heartbeat(body: unknown, token: string | null = tokenA) {
  return post(`/internal/jobs/${jobKey}/heartbeat`, body, token)
}

function fail(body: unknown, token: string | null = tokenA) {
  return post(`/internal/jobs/${jobKey}/fail`, body, token)
}

function failBody() {
  return {
    generation: 1,
    leaseEpoch: 1,
    leaseToken,
    kind: 'video-unavailable',
    stage: 'fetch-video-info',
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
