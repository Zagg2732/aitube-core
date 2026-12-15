import type {
  DiscoveryPreviewChannel,
  DiscoveryPreviewResponse,
  HumanVerdictReview,
} from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StageTabs } from '../../../src/features/discovery/components/StageTabs'
import {
  countJudgmentStages,
  findChannelJudgmentNavCurrent,
  STAGE_TABS,
} from '../../../src/features/discovery/model/judgment-stage'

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

describe('채널 판정 단계(judgment-stage)', () => {
  const data: DiscoveryPreviewResponse = {
    summary: { total: 8, pass: 4, review: 2, reject: 2 },
    channels: CHANNELS,
  }

  it('순서는 ① 1차(자동) → ② 2차(사용자)이고 건수는 전체 후보 수·2차 미검토 수다', () => {
    expect(STAGE_TABS.map((tab) => [tab.label, tab.href])).toEqual([
      ['① 1차 판정 (자동)', '/admin/discovery'],
      ['② 2차 판정 (사용자)', '/admin/review'],
    ])
    expect(countJudgmentStages(data)).toEqual({ first: 8, second: 3 })
  })

  it.each([
    ['/admin/discovery', 'page'],
    ['/admin/discovery/raw/UCsynthetic', 'true'],
    ['/admin/review', 'true'],
    ['/admin/reviewer', undefined],
    ['/admin/login', undefined],
  ])('사이드바 "채널 판정"의 aria-current는 경로 %s에서 %s다', (pathname, expected) => {
    expect(findChannelJudgmentNavCurrent(pathname)).toBe(expected)
  })

  it.each(['first', 'second'] as const)(
    '단계 탭은 현재 단계(%s)에만 aria-current=step을 두고 라벨에 건수를 붙인다',
    (current) => {
      const html = renderToStaticMarkup(
        createElement(StageTabs, { current, counts: countJudgmentStages(data) }),
      )
      const links = [...html.matchAll(/<a[^>]*>[^<]*<\/a>/g)].map((match) => match[0])
      expect(links.map((link) => link.includes('aria-current="step"'))).toEqual([
        current === 'first',
        current === 'second',
      ])
      expect(links[0]).toContain('① 1차 판정 (자동) 8')
      expect(links[1]).toContain('② 2차 판정 (사용자) 3')
    },
  )

  it('건수를 모르면(API 실패) 라벨만 보여준다', () => {
    expect(renderToStaticMarkup(createElement(StageTabs, { current: 'first' }))).toContain(
      '① 1차 판정 (자동)</a>',
    )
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
