// 워커 complete(POST /internal/jobs/:jobKey/complete) HTTP 배선 테스트. 실제 AppModule에 main.ts의 본문 파서 구성(configureBodyParsers)을
// 그대로 적용하고, 저장소(JobCompletionRepository·워커 인증용 PipelineRepository)와 판정 시계만 바꾼다(overrideProvider).
// 가짜 저장소는 고정 스냅샷(RUNNING 전사 잡)으로 판정 콜백을 부를 뿐 상태를 바꾸지 않는다.
// 판정 분기는 test/unit/pipeline, 재전송·원자성·잠금은 test/db/pipeline-complete.db.test.ts.
import { createHash } from 'node:crypto'
import {
  COMPLETE_BODY_LIMIT_BYTES,
  completeReceiptSchema,
  resultDigest,
} from '@aitube/job-contracts'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { configureBodyParsers } from '../../src/main.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import {
  type CompletionDecision,
  type CompletionSnapshot,
  JobCompletionRepository,
} from '../../src/modules/pipeline/repository/job-completion.repository.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'

type CompletionDecider = (snapshot: CompletionSnapshot) => CompletionDecision<unknown>

const tokenA = 'A'.repeat(43)
const leaseToken = `${'L'.repeat(42)}x`
const jobKey = 'transcribe-Synth_vid-1-large-v3'
const t0 = Date.parse('2026-12-09T00:00:00.000Z')

const completionRepository = {
  completeJob: vi.fn(async (key: string, _generation: number, decide: CompletionDecider) => {
    const decision = decide(runningSnapshot())
    if (!('write' in decision)) return decision
    return {
      receipt: {
        jobKey: key,
        generation: decision.write.revision.generation,
        leaseEpoch: decision.write.revision.leaseEpoch,
        digest: decision.write.revision.digest,
        revisionId: 1,
        completedAt: decision.write.at,
      },
      created: true,
      followUpCreated: true,
    }
  }),
}
const pipelineRepository = {
  findEnabledWorkerId: vi.fn(async (hash: string) => (hash === sha256(tokenA) ? 'worker-a' : null)),
}

let app: NestExpressApplication
let baseUrl: string

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JobCompletionRepository)
    .useValue(completionRepository)
    .overrideProvider(PipelineRepository)
    .useValue(pipelineRepository)
    .overrideProvider(LEASE_CLOCK)
    .useValue({ now: () => new Date(t0 + 1_000) })
    .compile()
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false })
  configureBodyParsers(app)
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  vi.clearAllMocks()
})

afterAll(async () => {
  await app.close()
})

describe('complete 응답 배선', () => {
  it('lease 보유자의 complete는 200 영수증(계약 형태, no-store)이다', async () => {
    const response = await complete(completeBody())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(completeReceiptSchema.parse(await response.json())).toEqual({
      jobKey,
      generation: 1,
      leaseEpoch: 1,
      digest: resultDigest(synthTranscript()),
      revisionId: 1,
      completedAt: '2026-12-09T00:00:01.000Z',
    })
  })

  it('거절은 계약의 상태 코드와 사유만 담은 본문이다(이전 epoch → 409 lease-lost)', async () => {
    const response = await complete(completeBody(synthTranscript(), { leaseEpoch: 2 }))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'lease-lost' })
  })

  it('결과 계약 위반(시각 역전)은 400이다', async () => {
    const reversed = synthTranscript()
    reversed.segments[1] = { start: 2, end: 1, text: '역전' }
    expect((await complete(completeBody(reversed))).status).toBe(400)
  })

  it('본문 형식 오류(digest 형식·result 배열)는 400, 워커 토큰 없음은 401이고 저장소를 부르지 않는다', async () => {
    for (const body of [
      completeBody(synthTranscript(), { digest: 'X'.repeat(64) }),
      { ...completeBody(), result: [] },
    ]) {
      expect((await complete(body)).status).toBe(400)
    }
    expect((await complete(completeBody(), null)).status).toBe(401)
    expect(completionRepository.completeJob).not.toHaveBeenCalled()
  })
})

describe('본문 한도(complete만 16MB, 다른 경로는 전역 기본 100kb)', () => {
  it('16MB에서 1KB 모자란 전사 complete는 받아서 200 영수증을 준다', async () => {
    const raw = bodyOfSize(COMPLETE_BODY_LIMIT_BYTES - 1024)
    const response = await postRaw(`/internal/jobs/${jobKey}/complete`, raw)
    expect(response.status).toBe(200)
  }, 60_000)

  it('16MB를 1바이트라도 넘으면 413이고 서비스에 닿지 않는다', async () => {
    const raw = JSON.stringify({ x: 'a'.repeat(COMPLETE_BODY_LIMIT_BYTES - 8 + 1) })
    expect(Buffer.byteLength(raw)).toBe(COMPLETE_BODY_LIMIT_BYTES + 1)
    const response = await postRaw(`/internal/jobs/${jobKey}/complete`, raw)
    expect(response.status).toBe(413)
    expect(completionRepository.completeJob).not.toHaveBeenCalled()
  }, 60_000)

  it('다른 경로(claim·heartbeat·관리자 잡 제출)는 기존 기본 한도 100kb를 넘으면 413이다', async () => {
    const raw = JSON.stringify({ generation: 1, pad: 'a'.repeat(110 * 1024) })
    for (const path of [
      `/internal/jobs/${jobKey}/claim`,
      `/internal/jobs/${jobKey}/heartbeat`,
      '/admin/pipeline/jobs',
      `/internal/jobs/${jobKey}/complete/extra`,
    ]) {
      expect((await postRaw(path, raw)).status).toBe(413)
    }
  })

  it('Bearer 헤더 없는 complete는 16MB 파서를 타지 않아 100kb를 넘으면 413(인증 전 큰 본문 버퍼링 방지)', async () => {
    const raw = JSON.stringify(completeBody(synthTranscript(2_000)))
    expect(Buffer.byteLength(raw)).toBeGreaterThan(110 * 1024)
    expect((await postRaw(`/internal/jobs/${jobKey}/complete`, raw, null)).status).toBe(413)
    expect((await postRaw(`/internal/jobs/${jobKey}/complete`, raw)).status).toBe(200)
  })
})

/** 판정 시각(t0 + 1초)에 lease가 유효한 RUNNING 전사 잡(epoch 1, worker-a) */
function runningSnapshot(): CompletionSnapshot {
  return {
    job: {
      jobKey,
      kind: 'transcribe',
      videoId: 'Synth_vid-1',
      params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
      state: 'RUNNING',
      generation: 1,
      attempt: 1,
      leaseEpoch: 1,
      leaseTokenHash: sha256(leaseToken),
      leaseOwner: 'worker-a',
      leaseExpiresAt: new Date(t0 + 60_000),
      deadlineAt: new Date(t0 + 1_800_000),
    },
    receipt: null,
    summaryModel: 'gemma4:12b',
  }
}

function synthTranscript(segments = 2) {
  return {
    source: 'whisper',
    model: 'large-v3',
    language: 'ko',
    segments: Array.from({ length: segments }, (_, index) => ({
      start: index * 1.5,
      end: index * 1.5 + 1.25,
      text: `합성 문장 ${index}`,
    })),
  }
}

function completeBody(result: Record<string, unknown> = synthTranscript(), overrides = {}) {
  return {
    generation: 1,
    leaseEpoch: 1,
    leaseToken,
    digest: resultDigest(result),
    result,
    ...overrides,
  }
}

/** 정확히 bytes 바이트가 되도록 마지막 세그먼트 텍스트를 채운 complete 본문 */
function bodyOfSize(bytes: number): string {
  const result = synthTranscript(20_000)
  const last = result.segments.at(-1) as { text: string }
  last.text += 'a'.repeat(bytes - Buffer.byteLength(JSON.stringify(completeBody(result))))
  const raw = JSON.stringify(completeBody(result))
  expect(Buffer.byteLength(raw)).toBe(bytes)
  return raw
}

function postRaw(path: string, raw: string, token: string | null = tokenA) {
  return fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: raw,
  })
}

function complete(body: unknown, token: string | null = tokenA) {
  return postRaw(`/internal/jobs/${jobKey}/complete`, JSON.stringify(body), token)
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
