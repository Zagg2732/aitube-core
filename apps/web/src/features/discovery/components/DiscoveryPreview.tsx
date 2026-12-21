import type { Decision } from '@aitube/contracts'
import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { FilterTabs } from '@/components/FilterTabs'
import type { DiscoveryPreviewResult } from '../api/discovery-preview'
import {
  DECISION_TABS,
  filterChannelsByDecision,
  formatDecisionTabLabel,
  toDecisionHref,
} from '../model/decision-tabs'
import { ChannelCardList } from './ChannelCardList'
import type { ReviewAction } from './ChannelReviewForm'
import type { HistoryAction } from './HumanReviewHistory'

interface DiscoveryPreviewProps {
  result: DiscoveryPreviewResult
  decision: Decision
  /** 관리자 판정 저장 서버 액션(app에서 주입) */
  reviewAction?: ReviewAction
  /** 판정 이력 조회 서버 액션(app에서 주입) */
  historyAction?: HistoryAction
}

/** 1차 필터 프리뷰: 통과/보류/거절 링크 탭(?decision=, 건수 표시) + 해당 판정의 채널 목록 */
export function DiscoveryPreview({
  result,
  decision: current,
  reviewAction,
  historyAction,
}: DiscoveryPreviewProps) {
  if (!result.ok) return <FailureAlert failure={result.failure} message={result.message} />

  const { summary, channels } = result.body
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-500">저장된 채널 {summary.total}개</p>
      <FilterTabs
        label="1차 판정 결과"
        tabs={DECISION_TABS.map((tab) => ({
          key: tab.decision,
          href: toDecisionHref(tab.decision),
          label: formatDecisionTabLabel(tab, summary),
          isCurrent: tab.decision === current,
        }))}
      />
      <ChannelCardList
        channels={filterChannelsByDecision(channels, current)}
        emptyMessage="해당 판정의 채널이 없습니다."
        reviewAction={reviewAction}
        historyAction={historyAction}
      />
    </div>
  )
}
