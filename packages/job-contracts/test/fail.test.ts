import { describe, expect, it } from 'vitest'
import {
  FAIL_REJECTION_STATUS,
  failReceiptSchema,
  failRejectionSchema,
  failRequestSchema,
  transcribeJobKey,
} from '../src/index.js'

const leaseToken = `${'A'.repeat(42)}_`
const request = {
  generation: 1,
  leaseEpoch: 2,
  leaseToken,
  kind: 'video-unavailable',
  stage: 'fetch-video-info',
}

describe('잡 실패 종료(fail) 계약', () => {
  it('요청은 lease 값과 영구 실패 kind·단계만 받고, 단계 없음은 null로만 보낸다', () => {
    expect(failRequestSchema.parse(request)).toEqual(request)
    const withoutStage = { ...request, kind: 'unsupported-job', stage: null }
    expect(failRequestSchema.parse(withoutStage)).toEqual(withoutStage)
    const { stage: _stage, ...missingStage } = request
    expect(failRequestSchema.safeParse(missingStage).success).toBe(false)
  })

  it('영구 실패가 아닌 kind(재시도 대상·서버 전용 상한 kind 둘)와 오류 원문 필드는 거절한다', () => {
    for (const kind of [
      'transcription-failed',
      'tool-missing',
      'attempts-exhausted',
      'orphan-exhausted',
    ]) {
      expect(failRequestSchema.safeParse({ ...request, kind }).success).toBe(false)
    }
    expect(failRequestSchema.safeParse({ ...request, message: '원문' }).success).toBe(false)
  })

  it('200 응답은 잡·lease와 기록된 kind·단계·시각이고, 거절은 lease-lost 409·not-found 404의 사유만 담는다', () => {
    const receipt = {
      jobKey: transcribeJobKey({ videoId: 'Synth_vid-1', whisperModel: 'large-v3' }),
      generation: 1,
      leaseEpoch: 2,
      kind: 'live-stream',
      stage: null,
      failedAt: '2026-12-10T00:00:00.000Z',
    }
    expect(failReceiptSchema.parse(receipt)).toEqual(receipt)
    expect(FAIL_REJECTION_STATUS).toEqual({ 'lease-lost': 409, 'not-found': 404 })
    expect(failRejectionSchema.safeParse({ reason: 'superseded' }).success).toBe(false)
  })
})
