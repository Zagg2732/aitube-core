import type { DiscoveryPreviewChannel, HumanVerdictReview } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  countReviewTabs,
  filterReviewTargets,
  parseReviewTab,
  REVIEW_TABS,
  selectChannelsForReviewTab,
} from '../../../src/features/discovery/model/review-tabs'

const CHANNELS = [
  createChannel('UCnew', 'pass', '2026-12-03T00:00:00.000Z'),
  createChannel('UCold', 'review', '2026-12-01T00:00:00.000Z'),
  createChannel('UCmid', 'pass', '2026-12-02T00:00:00.000Z'),
  // 1차 reject는 관리자 판정이 있어도 2차 대상이 아니다
  createChannel('UCrej', 'reject', '2026-11-01T00:00:00.000Z'),
  createChannel(
    'UCrejHeld',
    'reject',
    '2026-11-01T00:00:00.000Z',
    createReview('on_hold', '2026-12-09T00:00:00.000Z'),
  ),
  createChannel(
    'UCheldA',
    'pass',
    '2026-11-01T00:00:00.000Z',
    createReview('on_hold', '2026-12-05T00:00:00.000Z'),
  ),
  createChannel(
    'UCheldB',
    'review',
    '2026-11-02T00:00:00.000Z',
    createReview('on_hold', '2026-12-07T00:00:00.000Z'),
  ),
  createChannel(
    'UCok',
    'pass',
    '2026-11-03T00:00:00.000Z',
    createReview('approved', '2026-12-06T00:00:00.000Z'),
  ),
]

describe('2차 판정 대상·상태 탭(review-tabs)', () => {
  it('대상은 1차 pass·review뿐이고 1차 reject는 관리자 판정이 있어도 뺀다', () => {
    const targetIds = toChannelIds(filterReviewTargets(CHANNELS))
    expect(targetIds).not.toContain('UCrej')
    expect(targetIds).not.toContain('UCrejHeld')
    expect(targetIds).toHaveLength(6)
  })

  it('탭 순서는 미검토·승인·보류·거절이다', () => {
    expect(REVIEW_TABS.map((tab) => tab.label)).toEqual(['미검토', '승인', '보류', '거절'])
  })

  it.each([
    ['on_hold', 'on_hold'],
    [undefined, 'unreviewed'],
    ['ON_HOLD', 'unreviewed'],
    [['on_hold'], 'unreviewed'],
  ])('?status= 값 %j는 %s 탭이다(없거나 잘못되면 미검토)', (value, expected) => {
    expect(parseReviewTab(value)).toBe(expected)
  })

  it('미검토는 1차 판정 시각 오름차순, 그 외는 최신 관리자 판정 시각 내림차순이다', () => {
    expect(toChannelIds(selectChannelsForReviewTab(CHANNELS, 'unreviewed'))).toEqual([
      'UCold',
      'UCmid',
      'UCnew',
    ])
    expect(toChannelIds(selectChannelsForReviewTab(CHANNELS, 'on_hold'))).toEqual([
      'UCheldB',
      'UCheldA',
    ])
    expect(selectChannelsForReviewTab(CHANNELS, 'rejected')).toEqual([])
    // 원본 배열 순서는 바꾸지 않는다
    expect(CHANNELS[0].channelId).toBe('UCnew')
  })

  it('탭 건수는 2차 대상 기준이다', () => {
    expect(countReviewTabs(CHANNELS)).toEqual({
      unreviewed: 3,
      on_hold: 2,
      approved: 1,
      rejected: 0,
    })
  })
})

function createReview(
  status: HumanVerdictReview['status'],
  reviewedAt: string,
): HumanVerdictReview {
  return {
    status,
    reasonCode: null,
    reasonText: '합성 사유',
    reviewedBy: 'synthetic-admin',
    reviewedAt,
  }
}

function createChannel(
  channelId: string,
  decision: DiscoveryPreviewChannel['decision'],
  evaluatedAt: string,
  humanReview: HumanVerdictReview | null = null,
): DiscoveryPreviewChannel {
  return {
    channelId,
    title: `합성 ${channelId}`,
    customUrl: null,
    thumbnailUrl: null,
    description: '',
    publishedAt: null,
    country: null,
    defaultLanguage: null,
    subscriberCount: 5000,
    hiddenSubscriberCount: false,
    videoCount: 10,
    viewCount: null,
    uploadsPlaylistId: null,
    decision,
    reasons: [],
    signals: { categoryHints: [], matchedKeywords: [], subscriberTier: '1k_to_10k', flags: [] },
    ruleVersion: 'v1',
    evaluatedAt,
    lastFetchedAt: evaluatedAt,
    recentVideos: [],
    humanReview,
    humanReviewCount: humanReview ? 1 : 0,
  }
}

function toChannelIds(channels: DiscoveryPreviewChannel[]): string[] {
  return channels.map((channel) => channel.channelId)
}
