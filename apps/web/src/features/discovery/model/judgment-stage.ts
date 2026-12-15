import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { filterReviewTargets } from './review-tabs'

/** 채널 판정 단계(표시 순서 = 진행 순서). 1차 자동 판정 → 2차 사용자 판정 */
export type JudgmentStage = 'first' | 'second'

interface StageTab {
  stage: JudgmentStage
  label: string
  href: string
}

export const STAGE_TABS: readonly StageTab[] = [
  { stage: 'first', label: '① 1차 판정 (자동)', href: '/admin/discovery' },
  { stage: 'second', label: '② 2차 판정 (사용자)', href: '/admin/review' },
]

/**
 * 사이드바 "채널 판정" 항목. 1차·2차 단계 경로 모두 이 항목에 속한다.
 * 1차는 기본 규칙 결과라 거의 보지 않으므로 진입은 2차 판정으로 한다(탭 순서는 진행 순서 그대로)
 */
export const CHANNEL_JUDGMENT_NAV = {
  label: '채널 판정',
  href: '/admin/review',
} as const

/**
 * 현재 경로에 맞는 사이드바 "채널 판정" 항목의 aria-current.
 * 항목 경로(2차 판정) 자체면 page, 그 아래나 다른 단계 경로면 이 항목에 속한 위치라 true, 그 밖이면 없음
 */
export function findChannelJudgmentNavCurrent(pathname: string): 'page' | 'true' | undefined {
  if (pathname === CHANNEL_JUDGMENT_NAV.href) return 'page'
  return STAGE_TABS.some((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`))
    ? 'true'
    : undefined
}

/** 단계 탭 건수: 1차 = 전체 후보 수, 2차 = 1차 pass·review 중 관리자 판정이 없는(미검토) 수 */
export function countJudgmentStages(
  preview: DiscoveryPreviewResponse,
): Record<JudgmentStage, number> {
  return {
    first: preview.summary.total,
    second: filterReviewTargets(preview.channels).filter((channel) => channel.humanReview === null)
      .length,
  }
}
