import { describe, expect, it } from 'vitest'
import {
  claimGrantedSchema,
  claimRequestSchema,
  HEARTBEAT_INTERVAL_DIVISOR,
  heartbeatRequestSchema,
  heartbeatResponseSchema,
  LEASE_REJECTION_STATUS,
  LEASE_REJECTIONS,
  leaseRejectionSchema,
  transcribeJobKey,
  WORKER_TOKEN_PATTERN,
} from '../src/index.js'

const params = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }
const jobKey = transcribeJobKey(params)
const leaseToken = 'A'.repeat(42) + '_'
const granted = {
  jobKey,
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
  it('claim 요청은 1 이상 정수 세대만 받고 다른 필드는 거절한다', () => {
    expect(claimRequestSchema.parse({ generation: 2 })).toEqual({ generation: 2 })
    for (const invalid of [{}, { generation: 0 }, { generation: 1.5 }, { generation: 1, x: 1 }]) {
      expect(claimRequestSchema.safeParse(invalid).success).toBe(false)
    }
  })

  it('granted 응답은 종류별 파라미터를 검증하고, 종류와 파라미터가 어긋나면 거절한다', () => {
    expect(claimGrantedSchema.parse(granted)).toEqual(granted)
    const mismatched = { ...granted, kind: 'summarize' }
    expect(claimGrantedSchema.safeParse(mismatched).success).toBe(false)
    expect(claimGrantedSchema.safeParse({ ...granted, leaseEpoch: 0 }).success).toBe(false)
    expect(claimGrantedSchema.safeParse({ ...granted, extra: true }).success).toBe(false)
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
    expect(
      heartbeatResponseSchema.parse({
        leaseExpiresAt: granted.leaseExpiresAt,
        deadlineAt: granted.deadlineAt,
      }),
    ).toBeTruthy()
  })

  it('거절 사유와 상태 코드: superseded 409, lease-active 423(retryAt 필수), lease-lost 409, not-found 404', () => {
    expect(LEASE_REJECTION_STATUS).toEqual({
      superseded: 409,
      'lease-active': 423,
      'lease-lost': 409,
      'not-found': 404,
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
    expect(HEARTBEAT_INTERVAL_DIVISOR).toBe(3)
  })

  it('워커 토큰 형식(WORKER_TOKEN_PATTERN)은 43자 base64url만 받는다(패딩·공백·다른 길이 거절)', () => {
    const token = `${'w'.repeat(41)}-_`
    expect(WORKER_TOKEN_PATTERN.test(token)).toBe(true)
    for (const invalid of [
      token.slice(1),
      `${token}A`,
      `${token.slice(1)}=`,
      `${token.slice(1)}+`,
      ` ${token.slice(1)}`,
      `${token.slice(1)}\n`,
    ]) {
      expect(WORKER_TOKEN_PATTERN.test(invalid)).toBe(false)
    }
  })
})
