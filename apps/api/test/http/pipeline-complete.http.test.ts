// 워커 complete(POST /internal/jobs/:jobKey/complete) HTTP 테스트. 실제 AppModule 배선에 main.ts의 본문 파서 구성(configureBodyParsers)을
// 그대로 적용하고, 저장소(JobCompletionRepository·워커 인증용 PipelineRepository)와 판정 시계만 바꾼다(overrideProvider).
// 가드·검증 파이프·서비스·판정 규칙·본문 한도는 실제 코드다. 실제 PG 트랜잭션·원자성·잠금은 test/db/pipeline-complete.db.test.ts.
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
  type ReceiptRow,
} from '../../src/modules/pipeline/repository/job-completion.repository.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const tokenA = 'A'.repeat(43)
const tokenB = 'B'.repeat(43)
const workerHashes = new Map([
  [sha256(tokenA), 'worker-a'],
  [sha256(tokenB), 'worker-b'],
])
const leaseToken = `${'L'.repeat(42)}x`
const jobKey = 'transcribe-Synth_vid-1-large-v3'
const t0 = Date.parse('2026-12-09T00:00:00.000Z')
let nowMs = t0
const clock = { now: () => new Date(nowMs) }

type Job = NonNullable<CompletionSnapshot['job']>
/** 메모리 잡 1건과 영수증(가짜 저장소). 판정 콜백은 실제 서비스가 넘긴다 */
let job: Job
let stored: (ReceiptRow & { leaseTokenHash: string; workerId: string }) | null
let writes: number
const runningJob = (): Job => ({
  jobKey,
  kind: 'transcribe',
  videoId: 'Synth_vid-1',
  params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
  state: 'RUNNING',
  generation: 1,
  leaseEpoch: 1,
  leaseTokenHash: sha256(leaseToken),
  leaseOwner: 'worker-a',
  leaseExpiresAt: new Date(t0 + 60_000),
  deadlineAt: new Date(t0 + 1_800_000),
})

const completionRepository = {
  completeJob: vi.fn(
    async (
      key: string,
      generation: number,
      decide: (snapshot: CompletionSnapshot) => CompletionDecision<unknown>,
    ) => {
      const decision = decide({
        job: key === jobKey ? job : null,
        receipt: stored?.generation === generation ? stored : null,
        summaryModel: 'gemma4:12b',
      })
      if ('reject' in decision) return decision
      if ('replay' in decision) {
        const {
          leaseTokenHash: _hash,
          workerId: _worker,
          ...receipt
        } = stored as NonNullable<typeof stored>
        return { receipt, created: false, followUpCreated: false }
      }
      writes += 1
      const { write } = decision
      stored = {
        jobKey,
        generation: write.revision.generation,
        leaseEpoch: write.revision.leaseEpoch,
        digest: write.revision.digest,
        revisionId: writes,
        completedAt: write.at,
        leaseTokenHash: write.leaseTokenHash,
        workerId: write.revision.workerId,
      }
      job = {
        ...job,
        state: 'COMPLETED',
        leaseTokenHash: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        deadlineAt: null,
      }
      const { leaseTokenHash: _hash, workerId: _worker, ...receipt } = stored
      return { receipt, created: true, followUpCreated: write.followUp !== null }
    },
  ),
}
const pipelineRepository = {
  findEnabledWorkerId: vi.fn(async (hash: string) => workerHashes.get(hash) ?? null),
}

let app: NestExpressApplication
let baseUrl: string

const synthSummary = (model = 'gemma4:12b') => ({
  model,
  createdAt: '2026-12-09T09:00:00+09:00',
  attempts: 1,
  oneLine: '합성 한 줄 요약',
  keyPoints: ['합성 핵심'],
  details: [{ start: 0, content: '합성 구간' }],
  terms: [{ term: '합성 용어', description: '합성 설명' }],
  watchPoints: [
    {
      audience: '합성 시청자',
      reason: '합성 이유',
      scenes: [{ start: 0, description: '합성 장면' }],
    },
  ],
  aiTech: ['합성 AI'],
  generalTech: ['합성 도구'],
})

const synthTranscript = (segments = 2) => ({
  source: 'whisper',
  model: 'large-v3',
  language: 'ko',
  segments: Array.from({ length: segments }, (_, index) => ({
    start: index * 1.5,
    end: index * 1.5 + 1.25,
    text: `합성 문장 ${index}`,
  })),
})
const completeBody = (result: Record<string, unknown> = synthTranscript(), overrides = {}) => ({
  generation: 1,
  leaseEpoch: 1,
  leaseToken,
  digest: resultDigest(result),
  result,
  ...overrides,
})
const postRaw = (path: string, raw: string, token: string | null = tokenA) =>
  fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: raw,
  })
const complete = (body: unknown, token: string | null = tokenA, key = jobKey) =>
  postRaw(`/internal/jobs/${key}/complete`, JSON.stringify(body), token)

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JobCompletionRepository)
    .useValue(completionRepository)
    .overrideProvider(PipelineRepository)
    .useValue(pipelineRepository)
    .overrideProvider(LEASE_CLOCK)
    .useValue(clock)
    .compile()
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false })
  configureBodyParsers(app)
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  nowMs = t0
  job = runningJob()
  stored = null
  writes = 0
  vi.clearAllMocks()
})

afterAll(async () => {
  await app.close()
})

describe('complete 응답 코드', () => {
  it('lease 보유자의 complete는 200 영수증(계약 형태, no-store)이고 잡이 COMPLETED가 된다', async () => {
    nowMs = t0 + 1_000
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
    expect(job.state).toBe('COMPLETED')
  })

  it('응답을 잃었다고 보고 같은 토큰·digest로 다시 보내면 같은 영수증이고 저장은 1번뿐이다', async () => {
    const first = await (await complete(completeBody())).json()
    nowMs = t0 + 3_600_000
    const again = await complete(completeBody())
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(first)
    expect(writes).toBe(1)
  })

  it('같은 lease로 다른 digest를 다시 보내면 409 digest-mismatch이고 기존 영수증이 남는다', async () => {
    await complete(completeBody())
    const changed = synthTranscript(3)
    const response = await complete(completeBody(changed))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'digest-mismatch' })
    expect(stored?.digest).toBe(resultDigest(synthTranscript()))
    expect(writes).toBe(1)
  })

  it('digest가 result와 맞지 않으면 422 digest-invalid이고 저장소를 부르지 않는다', async () => {
    const response = await complete(
      completeBody(synthTranscript(), { digest: resultDigest(synthTranscript(3)) }),
    )
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ reason: 'digest-invalid' })
    expect(completionRepository.completeJob).not.toHaveBeenCalled()
    expect(job.state).toBe('RUNNING')
  })

  it.each([
    ['이전 epoch', { leaseEpoch: 2 }, tokenA, t0],
    ['다른 워커', {}, tokenB, t0],
    ['lease 만료(경계)', {}, tokenA, t0 + 60_000],
  ])('%s의 complete는 409 lease-lost이고 아무것도 쓰지 않는다', async (_n, change, token, at) => {
    nowMs = at
    const response = await complete(completeBody(synthTranscript(), change), token)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ reason: 'lease-lost' })
    expect(writes).toBe(0)
    expect(job.state).toBe('RUNNING')
  })

  it('없는 잡은 404, summarize 잡은 요약 결과로 200 영수증을 받고 모델 불일치는 400이다', async () => {
    const missing = await complete(completeBody(), tokenA, 'transcribe-Missing_v01-large-v3')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ reason: 'not-found' })

    job = {
      ...runningJob(),
      kind: 'summarize',
      params: { videoId: 'Synth_vid-1', transcriptJobKey: jobKey, summaryModel: 'gemma4:12b' },
    }
    const wrongModel = await complete(completeBody(synthSummary('qwen3:14b')))
    expect(wrongModel.status).toBe(400)
    expect(writes).toBe(0)

    const summaryResult = synthSummary()
    const summarize = await complete(completeBody(summaryResult))
    expect(summarize.status).toBe(200)
    expect(completeReceiptSchema.parse(await summarize.json())).toMatchObject({
      jobKey,
      generation: 1,
      leaseEpoch: 1,
      digest: resultDigest(summaryResult),
      revisionId: 1,
    })
    expect(job.state).toBe('COMPLETED')
    expect(writes).toBe(1)
  })

  it('전사 계약 위반(시각 역전·source 누락)은 400이고 쓰지 않는다', async () => {
    const reversed = synthTranscript()
    reversed.segments[1] = { start: 2, end: 1, text: '역전' }
    const { source: _source, ...noSource } = synthTranscript()
    for (const result of [reversed, noSource]) {
      const response = await complete(completeBody(result))
      expect(response.status).toBe(400)
    }
    expect(writes).toBe(0)
  })

  it('본문 형식 오류(digest 형식·result 배열·알 수 없는 필드·토큰 형식)는 400, 워커 토큰 없음은 401', async () => {
    for (const body of [
      completeBody(synthTranscript(), { digest: 'X'.repeat(64) }),
      { ...completeBody(), result: [] },
      completeBody(synthTranscript(), { extra: 1 }),
      completeBody(synthTranscript(), { leaseToken: 'short' }),
    ]) {
      expect((await complete(body)).status).toBe(400)
    }
    expect((await complete(completeBody(), null)).status).toBe(401)
    expect(completionRepository.completeJob).not.toHaveBeenCalled()
  })
})

describe('본문 한도(complete만 16MB, 다른 경로는 전역 기본 100kb)', () => {
  /** 정확히 bytes 바이트가 되도록 마지막 세그먼트 텍스트를 채운 complete 본문 */
  const bodyOfSize = (bytes: number) => {
    const result = synthTranscript(20_000)
    const measure = () => Buffer.byteLength(JSON.stringify(completeBody(result)))
    const last = result.segments.at(-1) as { text: string }
    last.text += 'a'.repeat(bytes - measure())
    const raw = JSON.stringify(completeBody(result))
    expect(Buffer.byteLength(raw)).toBe(bytes)
    return raw
  }

  it('16MB에서 1KB 모자란 전사 complete는 받아서 200 영수증을 준다', async () => {
    const raw = bodyOfSize(COMPLETE_BODY_LIMIT_BYTES - 1024)
    const response = await postRaw(`/internal/jobs/${jobKey}/complete`, raw)
    expect(response.status).toBe(200)
    expect(writes).toBe(1)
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
