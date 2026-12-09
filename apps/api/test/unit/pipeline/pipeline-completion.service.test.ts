// complete 서비스(PipelineCompletionService) 단위 테스트: digest 재계산·결과 계약·후속 잡 구성·로그를 가짜 저장소로 확인한다.
// 저장소는 판정 콜백에 합성 스냅샷(잠긴 잡·영수증·요약 모델)을 넘기고 결정을 기록한다. 실제 트랜잭션은 test/db/pipeline-complete.db.test.ts.
import { createHash } from 'node:crypto'
import { resultDigest } from '@aitube/job-contracts'
import { HttpException, Logger } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineCompletionService } from '../../../src/modules/pipeline/pipeline.service.js'
import type {
  CompletionDecision,
  CompletionSnapshot,
  JobCompletionRepository,
} from '../../../src/modules/pipeline/repository/job-completion.repository.js'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const t0 = Date.parse('2026-12-09T00:00:00.000Z')
const leaseToken = `${'L'.repeat(42)}x`
const jobKey = 'transcribe-Synth_vid-1-large-v3'

const transcript = () => ({
  source: 'whisper',
  model: 'large-v3',
  language: 'ko',
  segments: [
    { start: 0, end: 1.7605, text: '합성 문장 하나' },
    { start: 1.7605, end: 3.2, text: '합성 문장 둘' },
  ],
})

const summary = (model = 'gemma4:12b') => ({
  model,
  createdAt: '2026-12-09T09:00:00+09:00',
  attempts: 1,
  oneLine: '합성 한 줄 요약',
  keyPoints: ['합성 핵심 1'],
  details: [{ start: 0, content: '합성 구간 설명' }],
  terms: [{ term: '합성 용어', description: '합성 풀이' }],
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

const summarizeJobKey = 'summarize-Synth_vid-1-large-v3--gemma4%3A12b'

const body = (result: Record<string, unknown> = transcript(), digest = resultDigest(result)) => ({
  generation: 1,
  leaseEpoch: 2,
  leaseToken,
  digest,
  result,
})

const runningSnapshot = (summaryModel = 'gemma4:12b'): CompletionSnapshot => ({
  job: {
    jobKey,
    kind: 'transcribe',
    videoId: 'Synth_vid-1',
    params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
    state: 'RUNNING',
    generation: 1,
    leaseEpoch: 2,
    leaseTokenHash: sha256(leaseToken),
    leaseOwner: 'worker-a',
    leaseExpiresAt: new Date(t0 + 60_000),
    deadlineAt: new Date(t0 + 1_800_000),
  },
  receipt: null,
  summaryModel,
})

const summarizeSnapshot = (summaryModel = 'gemma4:12b'): CompletionSnapshot => ({
  job: {
    jobKey: summarizeJobKey,
    kind: 'summarize',
    videoId: 'Synth_vid-1',
    params: { videoId: 'Synth_vid-1', transcriptJobKey: jobKey, summaryModel },
    state: 'RUNNING',
    generation: 1,
    leaseEpoch: 2,
    leaseTokenHash: sha256(leaseToken),
    leaseOwner: 'worker-a',
    leaseExpiresAt: new Date(t0 + 60_000),
    deadlineAt: new Date(t0 + 1_800_000),
  },
  receipt: null,
  summaryModel,
})

const setup = (snapshot: CompletionSnapshot = runningSnapshot()) => {
  const decisions: CompletionDecision<unknown>[] = []
  const repository = {
    completeJob: vi.fn(
      async (
        key: string,
        _generation: number,
        decide: (s: CompletionSnapshot) => CompletionDecision<unknown>,
      ) => {
        const decision = decide(snapshot)
        decisions.push(decision)
        if ('reject' in decision) return decision
        return {
          receipt: {
            jobKey: key,
            generation: 1,
            leaseEpoch: 2,
            digest: 'write' in decision ? decision.write.revision.digest : 'f'.repeat(64),
            revisionId: 7,
            completedAt: new Date(t0 + 1_000),
          },
          created: 'write' in decision,
          followUpCreated: 'write' in decision && decision.write.followUp !== null,
        }
      },
    ),
  }
  const service = new PipelineCompletionService(repository as unknown as JobCompletionRepository, {
    now: () => new Date(t0 + 1_000),
  })
  return { service, repository, decisions }
}

/** 서버 로그 가로채기(출력하지 않음) */
const logged = () =>
  (['log', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(Logger.prototype, level).mockImplementation(() => {}),
  )
const logLines = (spies: ReturnType<typeof logged>) =>
  spies.flatMap((spy) => spy.mock.calls.map((call) => String(call[0]))).join('\n')

const statusOf = async (promise: Promise<unknown>) => {
  try {
    await promise
    return 200
  } catch (error) {
    return (error as HttpException).getStatus()
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('complete 서비스(PipelineCompletionService)', () => {
  it('승인: 정수 ms로 정규화한 전사·요청 digest·워커로 리비전을 쓰고, 설정의 요약 모델로 후속 summarize 잡을 만든다', async () => {
    const { service, decisions } = setup()
    const receipt = await service.completeJob('worker-a', jobKey, body())

    expect(receipt).toEqual({
      jobKey,
      generation: 1,
      leaseEpoch: 2,
      digest: resultDigest(transcript()),
      revisionId: 7,
      completedAt: '2026-12-09T00:00:01.000Z',
    })
    const [decision] = decisions
    expect(decision).toEqual({
      write: {
        revision: {
          kind: 'transcribe',
          generation: 1,
          leaseEpoch: 2,
          videoId: 'Synth_vid-1',
          whisperModel: 'large-v3',
          language: 'ko',
          transcript: {
            source: 'whisper',
            model: 'large-v3',
            language: 'ko',
            segments: [
              { startMs: 0, endMs: 1761, text: '합성 문장 하나' },
              { startMs: 1761, endMs: 3200, text: '합성 문장 둘' },
            ],
          },
          digest: resultDigest(transcript()),
          workerId: 'worker-a',
        },
        leaseTokenHash: sha256(leaseToken),
        at: new Date(t0 + 1_000),
        followUp: {
          jobKey: 'summarize-Synth_vid-1-large-v3--gemma4%3A12b',
          kind: 'summarize',
          videoId: 'Synth_vid-1',
          params: { videoId: 'Synth_vid-1', transcriptJobKey: jobKey, summaryModel: 'gemma4:12b' },
        },
      },
    })
  })

  it('요약 모델 설정이 바뀌면 후속 잡의 job_key·파라미터가 새 모델을 따른다(콜론 없음)', async () => {
    const { service, decisions } = setup(runningSnapshot('qwen3/vl:8b'))
    await service.completeJob('worker-a', jobKey, body())
    const [decision] = decisions
    const followUp = 'write' in decision ? decision.write.followUp : null
    expect(followUp?.jobKey).toBe('summarize-Synth_vid-1-large-v3--qwen3%2Fvl%3A8b')
    expect(followUp?.jobKey).not.toContain(':')
    expect(followUp?.params).toMatchObject({ summaryModel: 'qwen3/vl:8b' })
  })

  it('digest가 result와 맞지 않으면 저장소를 부르지 않고 422 digest-invalid', async () => {
    const { service, repository } = setup()
    const spies = logged()
    const tampered = body(transcript(), resultDigest({ ...transcript(), language: 'en' }))
    const error = await service.completeJob('worker-a', jobKey, tampered).catch((e) => e)
    expect(error).toBeInstanceOf(HttpException)
    expect(error.getStatus()).toBe(422)
    expect(error.getResponse()).toEqual({ reason: 'digest-invalid' })
    expect(repository.completeJob).not.toHaveBeenCalled()
    expect(logLines(spies)).toContain(
      `complete 거절(digest-invalid): job=${jobKey} worker=worker-a epoch=2`,
    )
  })

  it('결과 계약 위반(시각 역전)이나 잡과 다른 whisper 모델이면 400이고 아무것도 쓰지 않는다(위반 위치만 로그)', async () => {
    const reversed = transcript()
    reversed.segments[1] = { start: 1, end: 0.5, text: '역전' }
    const wrongModel = { ...transcript(), model: 'medium' }
    for (const result of [reversed, wrongModel]) {
      const { service, decisions } = setup()
      const spies = logged()
      expect(await statusOf(service.completeJob('worker-a', jobKey, body(result)))).toBe(400)
      expect(decisions[0]).toHaveProperty('reject.outcome', 'invalid-result')
      expect(logLines(spies)).not.toContain('역전')
      vi.restoreAllMocks()
    }
  })

  it('거절 사유별 상태 코드: 이전 epoch 409, 같은 lease 다른 digest 409, 잡 없음 404', async () => {
    const stale = setup()
    expect(
      await statusOf(stale.service.completeJob('worker-a', jobKey, { ...body(), leaseEpoch: 1 })),
    ).toBe(409)

    const snapshot = runningSnapshot()
    const completed: CompletionSnapshot = {
      ...snapshot,
      job: { ...(snapshot.job as NonNullable<CompletionSnapshot['job']>), state: 'COMPLETED' },
      receipt: {
        leaseEpoch: 2,
        leaseTokenHash: sha256(leaseToken),
        digest: 'f'.repeat(64),
        workerId: 'worker-a',
      },
    }
    const mismatch = setup(completed)
    const error = await mismatch.service.completeJob('worker-a', jobKey, body()).catch((e) => e)
    expect(error.getStatus()).toBe(409)
    expect(error.getResponse()).toEqual({ reason: 'digest-mismatch' })

    const missing = setup({ ...snapshot, job: null })
    expect(await statusOf(missing.service.completeJob('worker-a', jobKey, body()))).toBe(404)
  })

  it('summarize 승인: createdAt을 UTC 정수 ms로 정규화해 요약 리비전만 쓰고 후속 잡은 없다', async () => {
    const { service, decisions } = setup(summarizeSnapshot())
    const spies = logged()
    const input = summary()
    const receipt = await service.completeJob('worker-a', summarizeJobKey, body(input))

    expect(receipt).toEqual({
      jobKey: summarizeJobKey,
      generation: 1,
      leaseEpoch: 2,
      digest: resultDigest(input),
      revisionId: 7,
      completedAt: '2026-12-09T00:00:01.000Z',
    })
    const { createdAt: _createdAt, ...expectedSummary } = input
    expect(decisions[0]).toEqual({
      write: {
        revision: {
          kind: 'summarize',
          generation: 1,
          leaseEpoch: 2,
          videoId: 'Synth_vid-1',
          summaryModel: 'gemma4:12b',
          summary: { ...expectedSummary, createdAtMs: t0 },
          digest: resultDigest(input),
          workerId: 'worker-a',
        },
        leaseTokenHash: sha256(leaseToken),
        at: new Date(t0 + 1_000),
        followUp: null,
      },
    })
    const lines = logLines(spies)
    expect(lines).toContain(
      `complete 승인: job=${summarizeJobKey} worker=worker-a epoch=2 revision=7`,
    )
    expect(lines).not.toContain('후속 summarize')
    expect(lines).not.toContain('합성 한 줄 요약')
  })

  it('summarize 결과 계약 위반(오프셋 없는 createdAt)이나 모델 불일치는 400이고 쓰지 않는다', async () => {
    const noOffset = { ...summary(), createdAt: '2026-12-09T09:00:00' }
    const wrongModel = summary('qwen3:14b')
    for (const result of [noOffset, wrongModel]) {
      const { service, decisions } = setup(summarizeSnapshot())
      logged()
      expect(await statusOf(service.completeJob('worker-a', summarizeJobKey, body(result)))).toBe(
        400,
      )
      expect(decisions[0]).toHaveProperty('reject.outcome', 'invalid-result')
      vi.restoreAllMocks()
    }
  })

  it('같은 lease·digest 재전송은 저장소의 기존 영수증을 그대로 돌려준다(replay)', async () => {
    const snapshot = runningSnapshot()
    const { service, decisions } = setup({
      ...snapshot,
      job: { ...(snapshot.job as NonNullable<CompletionSnapshot['job']>), state: 'COMPLETED' },
      receipt: {
        leaseEpoch: 2,
        leaseTokenHash: sha256(leaseToken),
        digest: resultDigest(transcript()),
        workerId: 'worker-a',
      },
    })
    const spies = logged()
    expect((await service.completeJob('worker-a', jobKey, body())).revisionId).toBe(7)
    expect(decisions).toEqual([{ replay: true }])
    expect(logLines(spies)).toContain('complete 재응답(같은 lease·digest)')
  })

  it('요약 모델 설정 값이 summarize 계약에 맞지 않으면 500이고 쓰지 않는다', async () => {
    const { service, decisions } = setup(runningSnapshot('bad model'))
    logged()
    expect(await statusOf(service.completeJob('worker-a', jobKey, body()))).toBe(500)
    expect(decisions[0]).toEqual({ reject: { outcome: 'invalid-settings' } })
  })

  it('로그에는 토큰 원문·결과 본문이 없다(승인·거절 모두)', async () => {
    const spies = logged()
    const ok = setup()
    await ok.service.completeJob('worker-a', jobKey, body())
    const stale = setup()
    await stale.service
      .completeJob('worker-a', jobKey, { ...body(), leaseEpoch: 1 })
      .catch(() => {})
    const lines = logLines(spies)
    expect(lines).toContain('complete 승인')
    expect(lines).toContain('불일치=epoch')
    expect(lines).not.toContain(leaseToken)
    expect(lines).not.toContain('합성 문장')
  })
})
