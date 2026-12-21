import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import type { ApprovedChannelListResult } from '../api/approved-channels'
import { ApprovedChannelCard } from './ApprovedChannelCard'
import type { ReviewAction } from './ChannelReviewForm'

interface ApprovedChannelListProps {
  result: ApprovedChannelListResult
  /** 승인 취소(판정 저장) 서버 액션(app에서 주입) */
  reviewAction: ReviewAction
}

/** 승인 채널 목록(최신 승인순). 조회 실패는 원인별 안내, 없으면 빈 상태 */
export function ApprovedChannelList({ result, reviewAction }: ApprovedChannelListProps) {
  if (!result.ok) return <FailureAlert failure={result.failure} message={result.message} />

  const { items } = result.body
  if (items.length === 0) return <p className="text-sm text-zinc-500">승인된 채널이 없습니다.</p>
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-zinc-500">승인 채널 {items.length}개 · 최신 승인순</p>
      <ul className="flex flex-col gap-3">
        {items.map((channel) => (
          <ApprovedChannelCard
            key={channel.channelId}
            channel={channel}
            reviewAction={reviewAction}
          />
        ))}
      </ul>
    </div>
  )
}
