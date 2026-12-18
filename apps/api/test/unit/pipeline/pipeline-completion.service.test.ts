// complete 서비스(PipelineCompletionService) 단위 테스트: 잠금 전 digest 검사, 결과 계약·모델 대조, 리비전·후속 잡 구성을 가짜 저장소로 확인한다.
// 판정 분기는 completion.test.ts, 상태 코드 배선은 test/http/pipeline-complete.http.test.ts, 트랜잭션은 test/db/pipeline-complete.db.test.ts.
import { createHash } from 'node:crypto'
import { resultDigest } from '@aitube/job-contracts'
import { HttpException, Logger } from '@nestjs/common'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PipelineCompletionService } from '../../../src/modules/pipeline/pipeline.service.js'
import type {
  CompletionDecision,
  CompletionSnapshot,
  JobCompletionRepository,
} from '../../../src/modules/pipeline/repository/job-completion.repository.js'

type CompletionDecider = (snapshot: CompletionSnapshot) => CompletionDecision<unknown>

const t0 = Date.parse('2026-12-09T00:00:00.000Z')
const leaseToken = `${'L'.repeat(42)}x`
const transcribeKey = 'transcribe-Synth_vid-1-large-v3'
const summarizeKey = 'summarize-Synth_vid-1-large-v3--gemma4%3A12b'

beforeAll(() => {
  Logger.overrideLogger(false)
})

afterAll(() => {
  Logger.overrideLogger(['log', 'error', 'warn'])
})

describe('complete 서비스(PipelineCompletionService)', () => {
  it('전사 승인: 정수 ms로 정규화한 전사·요청 digest·워커로 리비전을 쓰고, 설정의 요약 모델로 후속 summarize 잡을 만든다', async () => {
    const { service, decisions } = createService(transcribeSnapshot('qwen3/vl:8b'))
    const receipt = await service.completeJob('worker-a', transcribeKey, completeBody())

    expect(receipt).toEqual({
      jobKey: transcribeKey,
      generation: 1,
      leaseEpoch: 2,
      digest: resultDigest(transcript()),
      revisionId: 7,
      completedAt: '2026-12-09T00:00:01.000Z',
    })
    expect(decisions).toEqual([
      {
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
            repetition: null,
            digest: resultDigest(transcript()),
            workerId: 'worker-a',
          },
          leaseTokenHash: sha256(leaseToken),
          at: new Date(t0 + 1_000),
          followUp: {
            jobKey: 'summarize-Synth_vid-1-large-v3--qwen3%2Fvl%3A8b',
            kind: 'summarize',
            videoId: 'Synth_vid-1',
            params: {
              videoId: 'Synth_vid-1',
              transcriptJobKey: transcribeKey,
              summaryModel: 'qwen3/vl:8b',
            },
          },
        },
      },
    ])
  })

  it('반복 전사 승인: 리비전에 처음 감지된 반복 구간을 싣고 후속 summarize 잡은 만들지 않는다', async () => {
    const { service, decisions } = createService(transcribeSnapshot())
    const repeated = transcript()
    for (let index = 0; index < 5; index++) {
      repeated.segments.push({ start: 4 + index, end: 5 + index, text: '같은 문장' })
    }
    await service.completeJob('worker-a', transcribeKey, completeBody(repeated))

    expect(decisions).toEqual([
      {
        write: expect.objectContaining({
          revision: expect.objectContaining({
            repetition: { startSec: 4, endSec: 9, firstSegmentIndex: 2, repeats: 5 },
          }),
          followUp: null,
        }),
      },
    ])
  })

  it('요약 승인: createdAt을 UTC 정수 ms로 정규화해 요약 리비전을 쓴다', async () => {
    const { service, decisions } = createService(summarizeSnapshot())
    const input = summary()
    await service.completeJob('worker-a', summarizeKey, completeBody(input))

    const { createdAt: _createdAt, ...expectedSummary } = input
    expect(decisions).toEqual([
      {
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
          followUp: {
            jobKey: 'classify-Synth_vid-1-gemma4%3A12b',
            kind: 'classify',
            videoId: 'Synth_vid-1',
            params: { videoId: 'Synth_vid-1', classificationModel: 'gemma4:12b' },
          },
        },
      },
    ])
  })

  it('digest가 result와 맞지 않으면 저장소를 부르지 않고 422 digest-invalid', async () => {
    const { service, repository } = createService(transcribeSnapshot())
    const tampered = completeBody(transcript(), resultDigest({ ...transcript(), language: 'en' }))
    const error = await service.completeJob('worker-a', transcribeKey, tampered).catch((e) => e)
    expect(error).toBeInstanceOf(HttpException)
    expect(error.getStatus()).toBe(422)
    expect(error.getResponse()).toEqual({ reason: 'digest-invalid' })
    expect(repository.completeJob).not.toHaveBeenCalled()
  })

  it.each([
    ['전사 계약 위반(시각 역전)', transcribeKey, transcribeSnapshot(), reversedTranscript()],
    [
      '잡과 다른 whisper 모델',
      transcribeKey,
      transcribeSnapshot(),
      { ...transcript(), model: 'medium' },
    ],
    [
      '요약 계약 위반(오프셋 없는 createdAt)',
      summarizeKey,
      summarizeSnapshot(),
      { ...summary(), createdAt: '2026-12-09T09:00:00' },
    ],
    ['잡과 다른 요약 모델', summarizeKey, summarizeSnapshot(), summary('qwen3:14b')],
  ])('%s이면 400이고 아무것도 쓰지 않는다', async (_name, jobKey, snapshot, result) => {
    const { service, decisions } = createService(snapshot)
    const error = await service
      .completeJob('worker-a', jobKey, completeBody(result))
      .catch((e) => e)
    expect(error.getStatus()).toBe(400)
    expect(decisions).toEqual([{ reject: expect.objectContaining({ outcome: 'invalid-result' }) }])
  })
})

/** 판정 콜백에 고정 스냅샷을 넘기고 결정을 기록하는 가짜 저장소와 서비스 */
function createService(snapshot: CompletionSnapshot) {
  const decisions: CompletionDecision<unknown>[] = []
  const repository = {
    completeJob: vi.fn(async (jobKey: string, _generation: number, decide: CompletionDecider) => {
      const decision = decide(snapshot)
      decisions.push(decision)
      if ('reject' in decision) return decision
      return {
        receipt: {
          jobKey,
          generation: 1,
          leaseEpoch: 2,
          digest: 'write' in decision ? decision.write.revision.digest : 'f'.repeat(64),
          revisionId: 7,
          completedAt: new Date(t0 + 1_000),
        },
        created: 'write' in decision,
        followUpQueued: false,
      }
    }),
  }
  const service = new PipelineCompletionService(repository as unknown as JobCompletionRepository, {
    now: () => new Date(t0 + 1_000),
  })
  return { service, repository, decisions }
}

function transcribeSnapshot(summaryModel = 'gemma4:12b'): CompletionSnapshot {
  return {
    job: {
      ...runningLease(),
      jobKey: transcribeKey,
      kind: 'transcribe',
      videoId: 'Synth_vid-1',
      params: { videoId: 'Synth_vid-1', whisperModel: 'large-v3' },
    },
    receipt: null,
    summaryModel,
  }
}

function summarizeSnapshot(): CompletionSnapshot {
  return {
    job: {
      ...runningLease(),
      jobKey: summarizeKey,
      kind: 'summarize',
      videoId: 'Synth_vid-1',
      params: {
        videoId: 'Synth_vid-1',
        transcriptJobKey: transcribeKey,
        summaryModel: 'gemma4:12b',
      },
    },
    receipt: null,
    summaryModel: 'gemma4:12b',
  }
}

function runningLease() {
  return {
    state: 'RUNNING',
    generation: 1,
    attempt: 2,
    leaseEpoch: 2,
    leaseTokenHash: sha256(leaseToken),
    leaseOwner: 'worker-a',
    leaseExpiresAt: new Date(t0 + 60_000),
    deadlineAt: new Date(t0 + 1_800_000),
  }
}

function completeBody(
  result: Record<string, unknown> = transcript(),
  digest = resultDigest(result),
) {
  return { generation: 1, leaseEpoch: 2, leaseToken, digest, result }
}

function transcript() {
  return {
    source: 'whisper',
    model: 'large-v3',
    language: 'ko',
    segments: [
      { start: 0, end: 1.7605, text: '합성 문장 하나' },
      { start: 1.7605, end: 3.2, text: '합성 문장 둘' },
    ],
  }
}

function reversedTranscript() {
  const reversed = transcript()
  reversed.segments[1] = { start: 1, end: 0.5, text: '역전' }
  return reversed
}

function summary(model = 'gemma4:12b') {
  return {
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
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
