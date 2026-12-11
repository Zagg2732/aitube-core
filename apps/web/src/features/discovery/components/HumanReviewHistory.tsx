'use client'

import type { HumanReview } from '@aitube/contracts'
import { useState, useTransition } from 'react'
import { formatDateTime } from '../model/format-date-time'
import {
  REVIEW_REASON_LABELS,
  REVIEW_STATUS_LABELS,
  type ReviewHistoryState,
} from '../model/human-review'

/** 이력 조회 서버 액션(app에서 주입). 세션 토큰은 서버에서만 쓴다 */
export type HistoryAction = (channelId: string) => Promise<ReviewHistoryState>

interface HumanReviewHistoryProps {
  channelId: string
  count: number
  action: HistoryAction
}

/** "판정 이력 (N건)" 접힘 영역. 처음 펼칠 때 서버 액션으로 조회한다. 0건이면 그리지 않는다 */
export function HumanReviewHistory({ channelId, count, action }: HumanReviewHistoryProps) {
  const [state, setState] = useState<ReviewHistoryState | null>(null)
  const [isPending, startTransition] = useTransition()
  if (count === 0) return null

  function loadHistory(isOpen: boolean) {
    if (!isOpen || state?.ok || isPending) return
    startTransition(async () => setState(await action(channelId)))
  }

  return (
    <details className="text-sm" onToggle={(event) => loadHistory(event.currentTarget.open)}>
      <summary className="cursor-pointer">판정 이력 ({count}건)</summary>
      {isPending && (
        <p role="status" className="text-zinc-500">
          불러오는 중…
        </p>
      )}
      {state && !state.ok && (
        <p role="alert" className="text-red-600">
          {state.message}
        </p>
      )}
      {state?.ok && (
        <ol className="mt-1 flex flex-col gap-1">
          {state.items.map((review, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 응답에 행 id가 없고 같은 시각·같은 판정이 겹칠 수 있어 순번을 섞는다(조회 후 목록 불변)
            <HistoryRow key={`${index}-${review.reviewedAt}-${review.status}`} review={review} />
          ))}
        </ol>
      )}
    </details>
  )
}

function HistoryRow({ review }: { review: HumanReview }) {
  return (
    <li>
      <strong>{REVIEW_STATUS_LABELS[review.status]}</strong>
      {review.reasonCode ? ` · ${REVIEW_REASON_LABELS[review.reasonCode]}` : ''}
      {review.reasonText ? ` · ${review.reasonText}` : ''}
      <span className="text-zinc-500">
        {' '}
        ({review.reviewedBy}, {formatDateTime(review.reviewedAt)})
      </span>
    </li>
  )
}
