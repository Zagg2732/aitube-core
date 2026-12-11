import { FailureAlert } from '@/components/FailureAlert'
import { FilterTabs } from '@/components/FilterTabs'
import type { DiscoveryPreviewResult } from '../api/discovery-preview'
import {
  countReviewTabs,
  REVIEW_TABS,
  type ReviewTab,
  selectChannelsForReviewTab,
  toReviewTabHref,
} from '../model/review-tabs'
import { ChannelCardList } from './ChannelCardList'
import type { ReviewAction } from './ChannelReviewForm'
import type { HistoryAction } from './HumanReviewHistory'

interface ReviewQueueProps {
  result: DiscoveryPreviewResult
  tab: ReviewTab
  reviewAction?: ReviewAction
  historyAction?: HistoryAction
}

/** 2차 판정 대기열: 1차 pass·review 채널을 미검토·보류·승인·거절 탭(건수)으로 나눠 보여준다 */
export function ReviewQueue({
  result,
  tab: current,
  reviewAction,
  historyAction,
}: ReviewQueueProps) {
  if (!result.ok) return <FailureAlert failure={result.failure} message={result.message} />

  const counts = countReviewTabs(result.body.channels)
  return (
    <div className="flex flex-col gap-6">
      <FilterTabs
        label="2차 판정 상태"
        tabs={REVIEW_TABS.map((item) => ({
          key: item.tab,
          href: toReviewTabHref(item.tab),
          label: `${item.label} ${counts[item.tab]}`,
          isCurrent: item.tab === current,
        }))}
      />
      <ChannelCardList
        channels={selectChannelsForReviewTab(result.body.channels, current)}
        emptyMessage="해당 상태의 채널이 없습니다."
        reviewAction={reviewAction}
        historyAction={historyAction}
      />
    </div>
  )
}
