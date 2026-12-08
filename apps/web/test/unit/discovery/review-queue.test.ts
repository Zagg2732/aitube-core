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
  channelsForReviewTab,
  parseReviewTab,
  REVIEW_TABS,
  reviewTabCounts,
  reviewTargets,
} from '../../../src/features/discovery/components/review-tabs'
import { StageTabs } from '../../../src/features/discovery/components/StageTabs'
import {
  CHANNEL_JUDGMENT_NAV,
  STAGE_TABS,
  stageCounts,
} from '../../../src/features/discovery/components/stage-tabs'

// 레이아웃 렌더용: Next 경계·세션 확인·할당량 링크·로그아웃 액션만 가짜로 둔다
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/features/admin-auth/api/admin-auth', () => ({
  ADMIN_LOGIN_PATH: '/admin/login',
  ADMIN_SESSION_COOKIE: 'aitube_admin_session',
  checkAdminSession: async () => 'valid',
}))
vi.mock(
  '@/features/discovery/components/stage-tabs',
  () => import('../../../src/features/discovery/components/stage-tabs'),
)
vi.mock('@/features/quota/components/QuotaConsoleLink', () => ({ QuotaConsoleLink: () => null }))
vi.mock('../../../src/app/admin/login/actions', () => ({ logoutAction: async () => undefined }))

const review = (status: HumanReview['status'], reviewedAt: string): HumanReview => ({
  status,
  reasonCode: null,
  reasonText: '합성 사유',
  reviewedBy: 'synthetic-admin',
  reviewedAt,
})

const channel = (
  channelId: string,
  decision: DiscoveryPreviewChannel['decision'],
  evaluatedAt: string,
  humanReview: HumanReview | null = null,
): DiscoveryPreviewChannel => ({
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
})

const channels = [
  channel('UCnew', 'pass', '2026-12-03T00:00:00.000Z'),
  channel('UCold', 'review', '2026-12-01T00:00:00.000Z'),
  channel('UCmid', 'pass', '2026-12-02T00:00:00.000Z'),
  // 1차 reject는 관리자 판정이 있어도 2차 대상이 아니다
  channel('UCrej', 'reject', '2026-11-01T00:00:00.000Z'),
  channel(
    'UCrejHeld',
    'reject',
    '2026-11-01T00:00:00.000Z',
    review('on_hold', '2026-12-09T00:00:00.000Z'),
  ),
  channel(
    'UCheldA',
    'pass',
    '2026-11-01T00:00:00.000Z',
    review('on_hold', '2026-12-05T00:00:00.000Z'),
  ),
  channel(
    'UCheldB',
    'review',
    '2026-11-02T00:00:00.000Z',
    review('on_hold', '2026-12-07T00:00:00.000Z'),
  ),
  channel(
    'UCok',
    'pass',
    '2026-11-03T00:00:00.000Z',
    review('approved', '2026-12-06T00:00:00.000Z'),
  ),
]
const ids = (list: DiscoveryPreviewChannel[]) => list.map((item) => item.channelId)

describe('2차 판정 대상·상태 탭(review-tabs)', () => {
  it('대상은 1차 pass·review뿐이고 1차 reject는 관리자 판정이 있어도 뺀다', () => {
    expect(ids(reviewTargets(channels))).not.toContain('UCrej')
    expect(ids(reviewTargets(channels))).not.toContain('UCrejHeld')
    expect(reviewTargets(channels)).toHaveLength(6)
  })

  it('탭 순서는 미검토·승인·보류·거절이고 ?status= 값이 없거나 잘못되면 미검토다', () => {
    expect(REVIEW_TABS.map((tab) => tab.label)).toEqual(['미검토', '승인', '보류', '거절'])
    for (const value of ['unreviewed', 'on_hold', 'approved', 'rejected'] as const) {
      expect(parseReviewTab(value)).toBe(value)
    }
    for (const value of [undefined, '', 'pass', 'ON_HOLD', ['on_hold']]) {
      expect(parseReviewTab(value)).toBe('unreviewed')
    }
  })

  it('미검토는 1차 판정 시각 오름차순, 그 외는 최신 관리자 판정 시각 내림차순이다', () => {
    expect(ids(channelsForReviewTab(channels, 'unreviewed'))).toEqual(['UCold', 'UCmid', 'UCnew'])
    expect(ids(channelsForReviewTab(channels, 'on_hold'))).toEqual(['UCheldB', 'UCheldA'])
    expect(ids(channelsForReviewTab(channels, 'approved'))).toEqual(['UCok'])
    expect(channelsForReviewTab(channels, 'rejected')).toEqual([])
    // 원본 배열 순서는 바꾸지 않는다
    expect(channels[0].channelId).toBe('UCnew')
  })

  it('탭 건수는 2차 대상 기준이다', () => {
    expect(reviewTabCounts(channels)).toEqual({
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
    channels,
  }

  it('순서는 ① 1차(자동) → ② 2차(사용자)이고 건수는 전체 후보 수·2차 미검토 수다', () => {
    expect(STAGE_TABS.map((tab) => [tab.label, tab.href])).toEqual([
      ['① 1차 판정 (자동)', '/admin/discovery'],
      ['② 2차 판정 (사용자)', '/admin/review'],
    ])
    expect(stageCounts(data)).toEqual({ first: 8, second: 3 })
  })

  it('현재 단계만 강조하고 두 단계 사이에 화살표를 둔다', () => {
    for (const current of ['first', 'second'] as const) {
      const html = renderToStaticMarkup(
        createElement(StageTabs, { current, counts: stageCounts(data) }),
      )
      const links = [...html.matchAll(/<a[^>]*>[^<]*<\/a>/g)].map((m) => m[0])
      expect(links.map((link) => link.includes('aria-current="step"'))).toEqual([
        current === 'first',
        current === 'second',
      ])
      expect(links[0]).toContain('① 1차 판정 (자동) 8')
      expect(links[1]).toContain('② 2차 판정 (사용자) 3')
      expect(html.indexOf('①')).toBeLessThan(html.indexOf('→'))
      expect(html.indexOf('→')).toBeLessThan(html.indexOf('②'))
    }
    // 건수를 모르면(API 실패) 라벨만
    expect(renderToStaticMarkup(createElement(StageTabs, { current: 'first' }))).toContain(
      '① 1차 판정 (자동)</a>',
    )
  })
})

describe('관리자 사이드바', () => {
  it('"채널 판정"이 두 단계 경로를 묶어 활성으로 보이고, 예정 목록에 "승인 검토"·"채널 발굴"이 없다', async () => {
    expect(CHANNEL_JUDGMENT_NAV.paths).toEqual(['/admin/discovery', '/admin/review'])
    const html = renderToStaticMarkup(
      await ProtectedAdminLayout({ children: null, params: Promise.resolve({}) } as never),
    )
    expect(html).toMatch(
      /<a[^>]*href="\/admin\/discovery"[^>]*aria-current="page"[^>]*>채널 판정<\/a>|<a[^>]*aria-current="page"[^>]*href="\/admin\/discovery"[^>]*>채널 판정<\/a>/,
    )
    expect(html).not.toContain('승인 검토')
    expect(html).not.toContain('채널 발굴')
    expect(html).toContain('알림')
    expect(html).toContain('통계')
  })
})
