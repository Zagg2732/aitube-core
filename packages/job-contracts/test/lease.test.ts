import { describe, expect, it } from 'vitest'
import {
  claimGrantedSchema,
  claimRequestSchema,
  classifyJobKey,
  heartbeatRequestSchema,
  heartbeatResponseSchema,
  LEASE_REJECTION_STATUS,
  LEASE_REJECTIONS,
  leaseRejectionSchema,
  summarizeJobKey,
  transcribeJobKey,
  WORKER_TOKEN_PATTERN,
} from '../src/index.js'

const params = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }
const leaseToken = `${'A'.repeat(42)}_`
const granted = {
  jobKey: transcribeJobKey(params),
  generation: 1,
  leaseEpoch: 1,
  leaseToken,
  leaseExpiresAt: '2026-12-09T00:01:00.000Z',
  deadlineAt: '2026-12-09T00:30:00.000Z',
  kind: 'transcribe',
  videoId: params.videoId,
  params,
}

describe('워커 lease 계약', () => {
  it('claim 요청은 세대만 받고 다른 필드는 거절한다', () => {
    expect(claimRequestSchema.parse({ generation: 2 })).toEqual({ generation: 2 })
    expect(claimRequestSchema.safeParse({ generation: 1, x: 1 }).success).toBe(false)
  })

  it('granted 응답은 종류별 파라미터를 검증하고, 종류와 파라미터가 어긋나면 거절한다', () => {
    expect(claimGrantedSchema.parse(granted)).toEqual(granted)
    expect(claimGrantedSchema.safeParse({ ...granted, kind: 'summarize' }).success).toBe(false)
    expect(claimGrantedSchema.safeParse({ ...granted, extra: true }).success).toBe(false)
  })

  it('summarize granted는 실행 입력(제목·초 단위 세그먼트)이 있어야 하고, 세그먼트는 전사 계약으로 검증한다', () => {
    const summarizeParams = {
      videoId: params.videoId,
      transcriptJobKey: transcribeJobKey(params),
      summaryModel: 'gemma4:12b',
    }
    const summarize = {
      ...granted,
      jobKey: summarizeJobKey({ ...params, summaryModel: summarizeParams.summaryModel }),
      kind: 'summarize',
      params: summarizeParams,
      input: { title: '', segments: [{ start: 0, end: 1.761, text: '합성 문장' }] },
    }
    expect(claimGrantedSchema.parse(summarize)).toEqual(summarize)
    const { input: _input, ...withoutInput } = summarize
    expect(claimGrantedSchema.safeParse(withoutInput).success).toBe(false)
    const reversed = { title: '', segments: [{ start: 2, end: 1, text: '역전' }] }
    expect(claimGrantedSchema.safeParse({ ...summarize, input: reversed }).success).toBe(false)
    // 전사 잡은 입력을 받지 않는다(strict)
    expect(claimGrantedSchema.safeParse({ ...granted, input: summarize.input }).success).toBe(false)
  })

  it('classify granted는 분류 모델과 요약·관리자 예시 입력을 받는다', () => {
    const classifyParams = { videoId: params.videoId, classificationModel: 'example/gemma:12b' }
    const input = {
      title: '제목',
      description: '',
      oneLine: '요약',
      keyPoints: ['핵심'],
      examples: [],
    }
    const classify = {
      ...granted,
      jobKey: classifyJobKey(classifyParams),
      kind: 'classify',
      params: classifyParams,
      input,
    }
    expect(classify.jobKey).toBe('classify-Synth_vid-1-example%2Fgemma%3A12b')
    expect(claimGrantedSchema.parse(classify)).toEqual(classify)
  })

  it('heartbeat 요청은 세대·epoch·43자 base64url 토큰만 받는다', () => {
    const body = { generation: 1, leaseEpoch: 1, leaseToken }
    expect(heartbeatRequestSchema.parse(body)).toEqual(body)
    for (const invalid of [
      { ...body, leaseToken: `${leaseToken}A` },
      { ...body, leaseToken: `${'A'.repeat(42)}=` },
      { ...body, leaseEpoch: 0 },
      { ...body, owner: 'worker-a' },
    ]) {
      expect(heartbeatRequestSchema.safeParse(invalid).success).toBe(false)
    }
    const response = { leaseExpiresAt: granted.leaseExpiresAt, deadlineAt: granted.deadlineAt }
    expect(heartbeatResponseSchema.parse(response)).toEqual(response)
  })

  it('거절 사유와 상태 코드: superseded 409, lease-active 423(retryAt 필수), lease-lost 409, not-found 404, failed 410', () => {
    expect(LEASE_REJECTION_STATUS).toEqual({
      superseded: 409,
      'lease-active': 423,
      'lease-lost': 409,
      'not-found': 404,
      failed: 410,
    })
    expect(leaseRejectionSchema.parse({ reason: LEASE_REJECTIONS.failed })).toEqual({
      reason: 'failed',
    })
    expect(leaseRejectionSchema.safeParse({ reason: LEASE_REJECTIONS.leaseActive }).success).toBe(
      false,
    )
    expect(
      leaseRejectionSchema.parse({ reason: 'lease-active', retryAt: granted.leaseExpiresAt }),
    ).toEqual({ reason: 'lease-active', retryAt: granted.leaseExpiresAt })
    // 세부 원인(epoch·owner 등)을 담는 필드는 계약에 없다
    expect(leaseRejectionSchema.safeParse({ reason: 'lease-lost', cause: 'epoch' }).success).toBe(
      false,
    )
  })

  it('워커 토큰 형식(WORKER_TOKEN_PATTERN)은 43자 base64url만 받는다(다른 길이·표준 base64 문자 거절)', () => {
    const token = `${'w'.repeat(41)}-_`
    expect(WORKER_TOKEN_PATTERN.test(token)).toBe(true)
    for (const invalid of [token.slice(1), `${token}A`, `${token.slice(1)}+`]) {
      expect(WORKER_TOKEN_PATTERN.test(invalid)).toBe(false)
    }
  })
})
