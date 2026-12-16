import type { ApprovedChannelCollectionResult } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  formatApprovedCollectionItem,
  formatDiscoveryUploadsStop,
} from '../../../src/features/discovery/model/discovery-collection'

type StatusCase = [ApprovedChannelCollectionResult, string]

describe('승인 채널 수집 결과 표시', () => {
  it.each<StatusCase>([
    [{ channelId: 'collected-id', status: 'collected', videoCount: 3 }, '수집 완료 · 3편'],
    [
      { channelId: 'failed-id', status: 'failed', videoCount: 0, code: 'quota_exceeded' },
      '수집 실패 (YouTube API 할당량 초과) · 0편',
    ],
    [{ channelId: 'busy-id', status: 'busy', videoCount: 0 }, '이미 수집 중 · 0편'],
    [{ channelId: 'revoked-id', status: 'not_approved', videoCount: 0 }, '미승인 채널 · 0편'],
    [{ channelId: 'missing-id', status: 'channel_missing', videoCount: 0 }, '채널 없음 · 0편'],
  ])('채널별 상태를 한국어로 표시한다 (%o)', (item, label) => {
    expect(formatApprovedCollectionItem(item)).toBe(`${item.channelId} · ${label}`)
  })
})

it('할당량으로 중단한 요청 순번을 표시한다', () => {
  expect(formatDiscoveryUploadsStop({ at: 3, message: 'quotaExceeded' })).toContain('3번째 요청')
})
