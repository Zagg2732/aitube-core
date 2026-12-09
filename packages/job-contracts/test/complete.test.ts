import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  COMPLETE_REJECTION_STATUS,
  COMPLETE_REJECTIONS,
  canonicalJson,
  completeReceiptSchema,
  completeRejectionSchema,
  completeRequestSchema,
  DEFAULT_SUMMARY_MODEL,
  JOB_KEY_MAX_LENGTH,
  MODEL_NAME_MAX_LENGTH,
  resultDigest,
  SUMMARY_MODEL_PATTERN,
  summarizeJobKey,
  summarizeJobParamsSchema,
  summaryModelSchema,
  transcribeJobKey,
  WHISPER_MODEL_PATTERN,
} from '../src/index.js'
import { loadFixture } from './fixture.js'

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

describe('결과 digest(정규 JSON + SHA-256)', () => {
  it('객체 키는 정렬하고 배열 순서는 유지하며 공백 없이 직렬화한다', () => {
    expect(canonicalJson({ b: 1, a: [3, { d: null, c: '가' }], e: true })).toBe(
      '{"a":[3,{"c":"가","d":null}],"b":1,"e":true}',
    )
  })

  it('키 순서가 다른 같은 결과는 같은 digest이고, 값 하나만 달라도 digest가 바뀐다', () => {
    const transcript = loadFixture('transcript.synthetic.json')
    const reordered = Object.fromEntries(Object.entries(transcript).reverse())
    expect(resultDigest(reordered)).toBe(resultDigest(transcript))
    expect(resultDigest(transcript)).toMatch(/^[0-9a-f]{64}$/)
    expect(resultDigest({ ...transcript, language: 'en' })).not.toBe(resultDigest(transcript))
  })

  it('digest는 정규 JSON의 UTF-8 SHA-256이다(워커가 같은 값을 계산할 수 있다)', () => {
    const value = { text: '한글 é', n: 1.5 }
    expect(resultDigest(value)).toBe(sha256('{"n":1.5,"text":"한글 é"}'))
  })

  it('JSON 값이 아닌 것(undefined·NaN·Infinity·bigint·함수)은 조용히 바꾸지 않고 거절한다', () => {
    for (const invalid of [
      { a: undefined },
      { a: Number.NaN },
      [Number.POSITIVE_INFINITY],
      { a: 1n },
      { a: () => 1 },
    ]) {
      expect(() => canonicalJson(invalid)).toThrow(TypeError)
    }
  })

  it('JSON 왕복(직렬화 → 파싱) 뒤에도 같은 digest다(서버가 받은 본문으로 재계산)', () => {
    const transcript = loadFixture('transcript.synthetic.json')
    expect(resultDigest(JSON.parse(JSON.stringify(transcript)))).toBe(resultDigest(transcript))
  })
})

describe('complete 요청·영수증 계약', () => {
  const request = {
    generation: 1,
    leaseEpoch: 2,
    leaseToken: `${'A'.repeat(42)}_`,
    digest: 'a'.repeat(64),
    result: { source: 'whisper' },
  }

  it('요청은 세대·epoch·토큰·digest·result 객체만 받는다', () => {
    expect(completeRequestSchema.parse(request)).toEqual(request)
    for (const invalid of [
      { ...request, digest: 'A'.repeat(64) },
      { ...request, digest: 'a'.repeat(63) },
      { ...request, result: [] },
      { ...request, leaseEpoch: 0 },
      { ...request, extra: 1 },
    ]) {
      expect(completeRequestSchema.safeParse(invalid).success).toBe(false)
    }
  })

  it('영수증은 리비전 ID와 UTC 완료 시각을 담고, 거절 본문은 사유만 담는다', () => {
    const receipt = {
      jobKey: 'transcribe-Synth_vid-1-large-v3',
      generation: 1,
      leaseEpoch: 2,
      digest: 'a'.repeat(64),
      revisionId: 7,
      completedAt: '2026-12-09T00:00:01.000Z',
    }
    expect(completeReceiptSchema.parse(receipt)).toEqual(receipt)
    expect(completeReceiptSchema.safeParse({ ...receipt, leaseTokenHash: 'x' }).success).toBe(false)
    expect(completeRejectionSchema.parse({ reason: 'digest-mismatch' })).toEqual({
      reason: 'digest-mismatch',
    })
    expect(
      completeRejectionSchema.safeParse({ reason: 'lease-lost', detail: 'epoch' }).success,
    ).toBe(false)
  })

  it('사유별 상태 코드: lease-lost·digest-mismatch 409, digest-invalid 422, not-found 404, unsupported-kind 501', () => {
    expect(COMPLETE_REJECTION_STATUS).toEqual({
      [COMPLETE_REJECTIONS.leaseLost]: 409,
      [COMPLETE_REJECTIONS.digestMismatch]: 409,
      [COMPLETE_REJECTIONS.digestInvalid]: 422,
      [COMPLETE_REJECTIONS.notFound]: 404,
      [COMPLETE_REJECTIONS.unsupportedKind]: 501,
    })
  })
})

describe('summarize job_key', () => {
  const base = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }

  it('요약 모델의 콜론·슬래시를 인코딩해 키에 콜론이 없다', () => {
    const key = summarizeJobKey({ ...base, summaryModel: DEFAULT_SUMMARY_MODEL })
    expect(key).toBe('summarize-Synth_vid-1-large-v3--gemma4%3A12b')
    expect(key).not.toContain(':')
    expect(summarizeJobKey({ ...base, summaryModel: 'org/model:7b' })).toBe(
      'summarize-Synth_vid-1-large-v3--org%2Fmodel%3A7b',
    )
  })

  /** 키 → (videoId, whisperModel, summaryModel): 11자 영상 ID 뒤 `-`, 그 뒤 첫 `--`가 모델 경계 */
  const parseSummarizeJobKey = (key: string) => {
    const match = /^summarize-(.{11})-(.+?)--(.+)$/.exec(key)
    if (!match) throw new Error(`형식이 아닙니다: ${key}`)
    const [, videoId, whisperModel, encoded] = match as unknown as [string, string, string, string]
    return { videoId, whisperModel, summaryModel: decodeURIComponent(encoded) }
  }

  it('보고서 예시 쌍 (large, v3-gemma4:12b)와 (large-v3, gemma4:12b)는 서로 다른 키다', () => {
    const a = summarizeJobKey({ ...base, whisperModel: 'large', summaryModel: 'v3-gemma4:12b' })
    const b = summarizeJobKey({ ...base, whisperModel: 'large-v3', summaryModel: 'gemma4:12b' })
    expect(a).toBe('summarize-Synth_vid-1-large--v3-gemma4%3A12b')
    expect(b).toBe('summarize-Synth_vid-1-large-v3--gemma4%3A12b')
    expect(a).not.toBe(b)
  })

  it('하이픈·점·밑줄·콜론·슬래시가 섞인 (영상 ID, whisper 모델, 요약 모델) 조합은 모두 다른 키이고 키에서 세 값을 되찾는다(전역 1:1)', () => {
    const videoIds = ['Synth_vid-1', '-a-b-c-d-e-', 'AAAAAAAAAAA']
    const whisperModels = [
      'large',
      'large-v3',
      'large-v3-turbo',
      'a-b',
      'a',
      'v3',
      'distil.large_v3',
    ]
    const summaryModels = [
      'gemma4:12b',
      'v3-gemma4:12b',
      'b-gemma4:12b',
      'gemma4-12b',
      'turbo-x',
      'a:b:c',
      'org/model-v2.1:7b',
      'x',
    ]
    const seen = new Map<string, string>()
    for (const videoId of videoIds) {
      for (const whisperModel of whisperModels) {
        for (const summaryModel of summaryModels) {
          const input = { videoId, whisperModel, summaryModel }
          const key = summarizeJobKey(input)
          expect(key).not.toContain(':')
          expect(parseSummarizeJobKey(key)).toEqual(input)
          const label = JSON.stringify(input)
          expect(seen.get(key) ?? label).toBe(label)
          seen.set(key, label)
        }
      }
    }
    expect(seen.size).toBe(videoIds.length * whisperModels.length * summaryModels.length)
  })

  it('패턴상 whisper 모델에는 `--`가 없고 두 모델 모두 `-`로 시작·끝나지 않는다(경계가 하나로 정해지는 근거)', () => {
    for (const invalid of ['large--v3', '-large', 'large-']) {
      expect(WHISPER_MODEL_PATTERN.test(invalid)).toBe(false)
    }
    for (const invalid of ['gemma4--12b', '-gemma4', 'gemma4-', 'gemma4:-12b']) {
      expect(SUMMARY_MODEL_PATTERN.test(invalid)).toBe(false)
    }
  })

  it('가장 긴 whisper 모델·인코딩 최대 길이의 요약 모델이어도 job_key 최대 길이 안이다', () => {
    const whisperModel = 'w'.repeat(MODEL_NAME_MAX_LENGTH)
    // 콜론이 많을수록 인코딩 뒤 길어진다: a:a:…(인코딩 길이 상한에 맞춘 가장 긴 값)
    let summaryModel = 'a'
    while (summaryModelSchema.safeParse(`${summaryModel}:a`).success) summaryModel += ':a'
    const key = summarizeJobKey({ videoId: base.videoId, whisperModel, summaryModel })
    expect(key.length).toBeLessThanOrEqual(JOB_KEY_MAX_LENGTH)
    expect(summaryModelSchema.safeParse(`${summaryModel}:a`).success).toBe(false)
  })

  it('summarize 파라미터는 전사 job_key·영상 ID·요약 모델이 맞을 때만 통과한다', () => {
    const transcriptJobKey = transcribeJobKey(base)
    expect(
      summarizeJobParamsSchema.safeParse({
        videoId: base.videoId,
        transcriptJobKey,
        summaryModel: DEFAULT_SUMMARY_MODEL,
      }).success,
    ).toBe(true)
  })
})
