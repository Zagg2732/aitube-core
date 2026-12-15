'use client'

import type { HumanReviewStatus, HumanReviewVerdict } from '@aitube/contracts'
import { useActionState, useEffect, useState } from 'react'
import {
  REVIEW_REASON_LABELS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_REASON,
  type ReviewFormState,
  resolveNextRequestKey,
} from '../model/human-review'

export type ReviewAction = (state: ReviewFormState, formData: FormData) => Promise<ReviewFormState>

interface ChannelReviewFormProps {
  channelId: string
  /** 판정 저장 서버 액션(app에서 주입) */
  action: ReviewAction
}

/** 폼이 고르는 판정 결과(심사 초기화는 승인 채널 관리 화면에서 한다) */
const STATUSES: readonly HumanReviewVerdict[] = ['approved', 'on_hold', 'rejected']
/** API 직접 작성 사유 최대 길이와 같다 */
const REASON_TEXT_MAX_LENGTH = 1000

/**
 * 관리자 판정 입력: 승인·보류·거절 + 상태에 맞는 사전 사유·직접 작성 사유(하나 이상).
 * requestKey는 브라우저에서 만든다. 실패(연결 오류 등) 뒤 다시 저장하면 같은 키로 재전송되어 중복 저장되지 않고,
 * 저장에 성공하거나 키 충돌(409)이면 그 응답의 키가 현재 키일 때만 새 키를 한 번 만든다(409 자동 재시도 없음).
 */
export function ChannelReviewForm({ channelId, action }: ChannelReviewFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)
  const [status, setStatus] = useState<HumanReviewStatus>('approved')
  const [requestKey, setRequestKey] = useState<string | null>(null)

  // 서버 렌더와 값이 달라지지 않게 키는 브라우저에서만 만든다. 응답(state)이 바뀔 때만 확인하고,
  // 그 응답이 폐기한 키가 현재 키일 때 한 번만 새 키로 바꾼다(새 키는 retiredKey와 달라 다시 바뀌지 않음)
  useEffect(() => {
    setRequestKey((current) => resolveNextRequestKey(current, state, createRequestKey))
  }, [state])

  const reason = REVIEW_STATUS_REASON[status]
  return (
    <form action={formAction} className="flex flex-col gap-2 text-sm">
      <input type="hidden" name="channelId" value={channelId} />
      <input type="hidden" name="requestKey" value={requestKey ?? ''} />
      <fieldset className="flex gap-3">
        <legend className="sr-only">관리자 판정</legend>
        {STATUSES.map((value) => (
          <label key={value} className="flex items-center gap-1">
            <input
              type="radio"
              name="status"
              value={value}
              checked={status === value}
              onChange={() => setStatus(value)}
            />
            {REVIEW_STATUS_LABELS[value]}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-1">
        <input type="checkbox" name="reasonCode" value={reason} defaultChecked />
        사유: {REVIEW_REASON_LABELS[reason]}
      </label>
      <label className="flex flex-col gap-1">
        직접 작성 사유(선택)
        <textarea
          name="reasonText"
          rows={2}
          maxLength={REASON_TEXT_MAX_LENGTH}
          className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={isPending || requestKey === null}
          className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {isPending ? '저장 중…' : '판정 저장'}
        </button>
        {state && (
          <p
            role={state.ok ? 'status' : 'alert'}
            className={state.ok ? 'text-zinc-500' : 'text-red-600'}
          >
            {state.message}
          </p>
        )}
      </div>
    </form>
  )
}

function createRequestKey(): string {
  return crypto.randomUUID()
}
