import Link from 'next/link'
import type { DiscoveryPreviewResult } from '../api/discovery-preview'
import { ChannelCard } from './ChannelCard'
import type { ReviewAction } from './ChannelReviewForm'
import type { HistoryAction } from './HumanReviewHistory'
import {
  countReviewTabs,
  REVIEW_TABS,
  type ReviewTab,
  selectChannelsForReviewTab,
  toReviewTabHref,
} from './review-tabs'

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
  if (!result.ok) {
    return (
      <section className="rounded-lg border border-red-300 bg-red-50 p-5 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50">
        <h2 className="mb-1 font-medium">API에 연결할 수 없습니다</h2>
        <p className="text-sm">{result.message}</p>
      </section>
    )
  }

  const counts = countReviewTabs(result.data.channels)
  const visible = selectChannelsForReviewTab(result.data.channels, current)
  return (
    <div className="flex flex-col gap-6">
      <nav className="flex gap-2">
        {REVIEW_TABS.map((item) => (
          <Link
            key={item.tab}
            href={toReviewTabHref(item.tab)}
            aria-current={item.tab === current ? 'page' : undefined}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm aria-[current=page]:bg-zinc-900 aria-[current=page]:text-white dark:border-zinc-700 dark:aria-[current=page]:bg-zinc-100 dark:aria-[current=page]:text-zinc-900"
          >
            {`${item.label} ${counts[item.tab]}`}
          </Link>
        ))}
      </nav>
      {visible.length === 0 ? (
        <p className="text-sm text-zinc-500">해당 상태의 채널이 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((channel) => (
            <ChannelCard
              key={channel.channelId}
              channel={channel}
              reviewAction={reviewAction}
              historyAction={historyAction}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
