import type {
  DiscoveryPreviewChannel,
  DiscoveryPreviewResponse,
  HumanReview,
} from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import ProtectedAdminLayout from '../../../src/app/admin/(protected)/layout'
import {
  countReviewTabs,
  filterReviewTargets,
  parseReviewTab,
  REVIEW_TABS,
  selectChannelsForReviewTab,
} from '../../../src/features/discovery/components/review-tabs'
import { StageTabs } from '../../../src/features/discovery/components/StageTabs'
import {
  countJudgmentStages,
  STAGE_TABS,
} from '../../../src/features/discovery/components/stage-tabs'

// 레이아웃 렌더용: Next 경계·세션 확인·할당량 링크·로그아웃 액션만 가짜로 둔다
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/features/admin-auth/api/admin-auth', () => ({
  ADMIN_LOGIN_PATH: '/admin/login',
  ADMIN_SESSION_COOKIE: 'aitube_admin_session',
  fetchAdminSessionState: async () => 'valid',
}))
vi.mock('@/features/quota/components/QuotaConsoleLink', () => ({ QuotaConsoleLink: () => null }))
vi.mock('../../../src/app/admin/login/actions', () => ({ logoutAction: async () => undefined }))

/** 현재 탭으로 표시된 '채널 판정' 링크(속성 순서 무관) */
const CURRENT_DISCOVERY_TAB_PATTERN =
  /<a[^>]*href="\/admin\/discovery"[^>]*aria-current="page"[^>]*>채널 판정<\/a>|<a[^>]*aria-current="page"[^>]*href="\/admin\/discovery"[^>]*>채널 판정<\/a>/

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

describe('채널 판정 단계 탭(stage-tabs·StageTabs)', () => {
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

  it.each(['first', 'second'] as const)(
    '현재 단계(%s)만 강조하고 두 단계 사이에 화살표를 둔다',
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
      expect(html.indexOf('①')).toBeLessThan(html.indexOf('→'))
      expect(html.indexOf('→')).toBeLessThan(html.indexOf('②'))
    },
  )

  it('건수를 모르면(API 실패) 라벨만 보여준다', () => {
    expect(renderToStaticMarkup(createElement(StageTabs, { current: 'first' }))).toContain(
      '① 1차 판정 (자동)</a>',
    )
  })
})

describe('관리자 사이드바', () => {
  it('"채널 판정"이 활성으로 보이고, 예정 목록에 "승인 검토"·"채널 발굴"이 없다', async () => {
    const html = renderToStaticMarkup(
      await ProtectedAdminLayout({ children: null, params: Promise.resolve({}) } as never),
    )
    expect(html).toMatch(CURRENT_DISCOVERY_TAB_PATTERN)
    expect(html).not.toContain('승인 검토')
    expect(html).not.toContain('채널 발굴')
    expect(html).toContain('알림')
    expect(html).toContain('통계')
  })
})

function createReview(status: HumanReview['status'], reviewedAt: string): HumanReview {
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
  humanReview: HumanReview | null = null,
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
