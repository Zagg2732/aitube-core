import type { Decision, DiscoveryPreviewResponse } from '@aitube/contracts'

type PreviewChannels = DiscoveryPreviewResponse['channels']
type PreviewSummary = DiscoveryPreviewResponse['summary']

interface DecisionTab {
  decision: Decision
  label: string
}

/** 판정 탭(표시 순서 고정). 링크 탭이라 서버 컴포넌트에서 그대로 쓴다. */
export const DECISION_TABS: readonly DecisionTab[] = [
  { decision: 'pass', label: '통과' },
  { decision: 'review', label: '보류' },
  { decision: 'reject', label: '거절' },
]

/** `?decision=` 값을 판정으로 해석한다. 없거나 잘못된 값(배열 포함)은 pass. */
export function parseDecision(value: string | string[] | undefined): Decision {
  return value === 'review' || value === 'reject' ? value : 'pass'
}

export function toDecisionHref(decision: Decision): string {
  return `?decision=${decision}`
}

/** 탭 라벨: "통과 3"처럼 summary 건수를 붙인다. */
export function formatDecisionTabLabel(tab: DecisionTab, summary: PreviewSummary): string {
  return `${tab.label} ${summary[tab.decision]}`
}

/** 선택한 판정의 채널만 고른다(API가 준 순서 유지). */
export function filterChannelsByDecision(
  channels: PreviewChannels,
  decision: Decision,
): PreviewChannels {
  return channels.filter((channel) => channel.decision === decision)
}
