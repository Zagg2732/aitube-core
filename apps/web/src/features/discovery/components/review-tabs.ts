import type { DiscoveryPreviewChannel, HumanReviewStatus } from '@aitube/contracts'

/** 2차 판정 상태 탭. 미검토 = 관리자 판정 기록 없음 */
export type ReviewTab = 'unreviewed' | HumanReviewStatus

/** 탭 순서 고정(미검토가 기본·첫 탭) */
export const REVIEW_TABS: readonly { tab: ReviewTab; label: string }[] = [
  { tab: 'unreviewed', label: '미검토' },
  { tab: 'approved', label: '승인' },
  { tab: 'on_hold', label: '보류' },
  { tab: 'rejected', label: '거절' },
]

/** `?status=` 값을 탭으로 해석한다. 없거나 잘못된 값(배열 포함)은 미검토 */
export function parseReviewTab(value: string | string[] | undefined): ReviewTab {
  return REVIEW_TABS.some((item) => item.tab === value) ? (value as ReviewTab) : 'unreviewed'
}

export const reviewTabHref = (tab: ReviewTab) => `?status=${tab}`

/** 2차 판정 대상: 1차 판정이 pass·review인 채널(1차 reject는 대상 아님) */
export function reviewTargets(
  channels: readonly DiscoveryPreviewChannel[],
): DiscoveryPreviewChannel[] {
  return channels.filter((channel) => channel.decision !== 'reject')
}

const tabOf = (channel: DiscoveryPreviewChannel): ReviewTab =>
  channel.humanReview?.status ?? 'unreviewed'

/** 탭별 건수(2차 대상 기준) */
export function reviewTabCounts(
  channels: readonly DiscoveryPreviewChannel[],
): Record<ReviewTab, number> {
  const counts: Record<ReviewTab, number> = { unreviewed: 0, on_hold: 0, approved: 0, rejected: 0 }
  for (const channel of reviewTargets(channels)) counts[tabOf(channel)] += 1
  return counts
}

const time = (iso: string) => Date.parse(iso)

/**
 * 선택한 탭의 2차 대상 채널. 미검토는 1차 판정을 오래전에 받은 순(evaluatedAt 오름차순),
 * 그 외는 최신 관리자 판정 순(reviewedAt 내림차순). 같은 시각은 channelId 순으로 고정한다.
 */
export function channelsForReviewTab(
  channels: readonly DiscoveryPreviewChannel[],
  tab: ReviewTab,
): DiscoveryPreviewChannel[] {
  const selected = reviewTargets(channels).filter((channel) => tabOf(channel) === tab)
  const byId = (a: DiscoveryPreviewChannel, b: DiscoveryPreviewChannel) =>
    a.channelId < b.channelId ? -1 : a.channelId > b.channelId ? 1 : 0
  return selected.sort((a, b) =>
    tab === 'unreviewed'
      ? time(a.evaluatedAt) - time(b.evaluatedAt) || byId(a, b)
      : time(b.humanReview?.reviewedAt ?? '') - time(a.humanReview?.reviewedAt ?? '') || byId(a, b),
  )
}
