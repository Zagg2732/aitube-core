import type { Decision } from '@aitube/contracts'
import Link from 'next/link'
import type { DiscoveryPreviewResult } from '../api/discovery-preview'
import { ChannelCard } from './ChannelCard'
import type { ReviewAction } from './ChannelReviewForm'
import {
  DECISION_TABS,
  filterChannelsByDecision,
  formatDecisionTabLabel,
  toDecisionHref,
} from './decision-tabs'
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
  if (!result.ok) {
    return (
      <section className="rounded-lg border border-red-300 bg-red-50 p-5 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50">
        <h2 className="mb-1 font-medium">API에 연결할 수 없습니다</h2>
        <p className="text-sm">{result.message}</p>
      </section>
    )
  }

  const { summary, channels } = result.body
  const visible = filterChannelsByDecision(channels, current)

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-500">저장된 채널 {summary.total}개</p>
      <nav className="flex gap-2">
        {DECISION_TABS.map((tab) => (
          <Link
            key={tab.decision}
            href={toDecisionHref(tab.decision)}
            aria-current={tab.decision === current ? 'page' : undefined}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm aria-[current=page]:bg-zinc-900 aria-[current=page]:text-white dark:border-zinc-700 dark:aria-[current=page]:bg-zinc-100 dark:aria-[current=page]:text-zinc-900"
          >
            {formatDecisionTabLabel(tab, summary)}
          </Link>
        ))}
      </nav>
      {visible.length === 0 ? (
        <p className="text-sm text-zinc-500">해당 판정의 채널이 없습니다.</p>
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
