import type { DiscoveryPreviewChannel } from '@aitube/contracts'
import { ChannelCard } from './ChannelCard'
import type { ReviewAction } from './ChannelReviewForm'
import type { HistoryAction } from './HumanReviewHistory'

interface ChannelCardListProps {
  channels: readonly DiscoveryPreviewChannel[]
  /** 고른 탭에 채널이 없을 때의 고정 안내 */
  emptyMessage: string
  reviewAction?: ReviewAction
  historyAction?: HistoryAction
}

/** 탭으로 고른 채널 카드 목록(1차·2차 판정 화면 공용) */
export function ChannelCardList({
  channels,
  emptyMessage,
  reviewAction,
  historyAction,
}: ChannelCardListProps) {
  if (channels.length === 0) return <p className="text-sm text-zinc-500">{emptyMessage}</p>
  return (
    <ul className="flex flex-col gap-3">
      {channels.map((channel) => (
        <ChannelCard
          key={channel.channelId}
          channel={channel}
          reviewAction={reviewAction}
          historyAction={historyAction}
        />
      ))}
    </ul>
  )
}
