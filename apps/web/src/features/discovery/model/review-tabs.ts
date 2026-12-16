import type { DiscoveryPreviewChannel, HumanReviewVerdict } from '@aitube/contracts'

/** 2차 판정 상태 탭. 미검토 = 현재 관리자 판정 없음(기록 없음·최신 기록이 심사 초기화) */
export type ReviewTab = 'unreviewed' | HumanReviewVerdict

type CompareChannels = (a: DiscoveryPreviewChannel, b: DiscoveryPreviewChannel) => number

interface ReviewTabItem {
  tab: ReviewTab
  label: string
}

/** 탭 순서 고정(미검토가 기본·첫 탭) */
export const REVIEW_TABS: readonly ReviewTabItem[] = [
  { tab: 'unreviewed', label: '미검토' },
  { tab: 'approved', label: '승인' },
  { tab: 'on_hold', label: '보류' },
  { tab: 'rejected', label: '거절' },
]

/** `?status=` 값을 탭으로 해석한다. 없거나 잘못된 값(배열 포함)은 미검토 */
export function parseReviewTab(value: string | string[] | undefined): ReviewTab {
  return REVIEW_TABS.some((item) => item.tab === value) ? (value as ReviewTab) : 'unreviewed'
}

export function toReviewTabHref(tab: ReviewTab): string {
  return `?status=${tab}`
}

/** 현재 관리자 판정이 있는 채널은 1차 재평가 이후에도 2차 판정 탭에 남긴다. */
export function filterReviewTargets(
  channels: readonly DiscoveryPreviewChannel[],
): DiscoveryPreviewChannel[] {
  return channels.filter((channel) => channel.decision !== 'reject' || channel.humanReview !== null)
}

/** 탭별 건수(2차 대상 기준) */
export function countReviewTabs(
  channels: readonly DiscoveryPreviewChannel[],
): Record<ReviewTab, number> {
  const counts: Record<ReviewTab, number> = { unreviewed: 0, on_hold: 0, approved: 0, rejected: 0 }
  for (const channel of filterReviewTargets(channels)) counts[toReviewTab(channel)] += 1
  return counts
}

/**
 * 선택한 탭의 2차 대상 채널. 미검토는 1차 판정을 오래전에 받은 순(evaluatedAt 오름차순),
 * 그 외는 최신 관리자 판정 순(reviewedAt 내림차순). 같은 시각은 channelId 순으로 고정한다.
 */
export function selectChannelsForReviewTab(
  channels: readonly DiscoveryPreviewChannel[],
  tab: ReviewTab,
): DiscoveryPreviewChannel[] {
  const compare: CompareChannels =
    tab === 'unreviewed' ? compareByEvaluatedAt : compareByReviewedAtDesc
  return filterReviewTargets(channels)
    .filter((channel) => toReviewTab(channel) === tab)
    .sort(compare)
}

function toReviewTab(channel: DiscoveryPreviewChannel): ReviewTab {
  return channel.humanReview?.status ?? 'unreviewed'
}

function compareByEvaluatedAt(a: DiscoveryPreviewChannel, b: DiscoveryPreviewChannel): number {
  return Date.parse(a.evaluatedAt) - Date.parse(b.evaluatedAt) || compareChannelId(a, b)
}

function compareByReviewedAtDesc(a: DiscoveryPreviewChannel, b: DiscoveryPreviewChannel): number {
  // 미검토가 아닌 탭의 채널은 humanReview가 있다(?? ''는 타입 좁히기용)
  const reviewedAtA = Date.parse(a.humanReview?.reviewedAt ?? '')
  const reviewedAtB = Date.parse(b.humanReview?.reviewedAt ?? '')
  return reviewedAtB - reviewedAtA || compareChannelId(a, b)
}

function compareChannelId(a: DiscoveryPreviewChannel, b: DiscoveryPreviewChannel): number {
  if (a.channelId < b.channelId) return -1
  if (a.channelId > b.channelId) return 1
  return 0
}
