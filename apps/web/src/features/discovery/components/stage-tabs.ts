import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { reviewTargets } from './review-tabs'

/** 채널 판정 단계(표시 순서 = 진행 순서). 1차 자동 판정 → 2차 사용자 판정 */
export type JudgmentStage = 'first' | 'second'

export const STAGE_TABS: readonly { stage: JudgmentStage; label: string; href: string }[] = [
  { stage: 'first', label: '① 1차 판정 (자동)', href: '/admin/discovery' },
  { stage: 'second', label: '② 2차 판정 (사용자)', href: '/admin/review' },
]

/** 사이드바 "채널 판정" 항목. 두 단계 경로 모두 이 항목에 속한다 */
export const CHANNEL_JUDGMENT_NAV = {
  label: '채널 판정',
  href: '/admin/discovery',
  paths: STAGE_TABS.map((tab) => tab.href),
} as const

/** 단계 탭 건수: 1차 = 전체 후보 수, 2차 = 1차 pass·review 중 관리자 판정이 없는(미검토) 수 */
export function stageCounts(data: DiscoveryPreviewResponse): Record<JudgmentStage, number> {
  return {
    first: data.summary.total,
    second: reviewTargets(data.channels).filter((channel) => channel.humanReview === null).length,
  }
}
