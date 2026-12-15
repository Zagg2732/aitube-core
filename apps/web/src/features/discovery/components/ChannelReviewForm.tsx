'use client'

import type { HumanReviewStatus } from '@aitube/contracts'
import { useActionState, useEffect, useState } from 'react'
import {
  REVIEW_REASON_LABELS,
  REVIEW_STATUS_REASON,
  type ReviewFormState,
  type ReviewOption,
  resolveNextRequestKey,
} from '../model/human-review'

export type ReviewAction = (state: ReviewFormState, formData: FormData) => Promise<ReviewFormState>

interface ChannelReviewFormProps {
  channelId: string
  /** 판정 저장 서버 액션(app에서 주입) */
  action: ReviewAction
  /** 고를 수 있는 판정(첫 항목이 기본 선택) */
  options: readonly ReviewOption[]
  /** 있으면 저장 전에 이 안내와 고른 판정을 보여 주고 한 번 더 확인받는다 */
  confirmNotice?: string
}

/** API 직접 작성 사유 최대 길이와 같다 */
const REASON_TEXT_MAX_LENGTH = 1000

/**
 * 관리자 판정 입력: 판정 선택 + 상태에 맞는 사전 사유·직접 작성 사유(하나 이상).
 * 2차 판정(승인·보류·거절)과 승인 채널의 승인 취소(거절·보류·심사 초기화, 확인 1회)가 같이 쓴다.
 * requestKey는 브라우저에서 만든다. 실패(연결 오류 등) 뒤 다시 저장하면 같은 키로 재전송되어 중복 저장되지 않고,
 * 저장에 성공하거나 키 충돌(409)이면 그 응답의 키가 현재 키일 때만 새 키를 한 번 만든다(409 자동 재시도 없음).
 */
export function ChannelReviewForm({
  channelId,
  action,
  options,
  confirmNotice,
}: ChannelReviewFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)
  const [status, setStatus] = useState<HumanReviewStatus>(options[0].status)
  const [isConfirming, setIsConfirming] = useState(false)
  const [requestKey, setRequestKey] = useState<string | null>(null)

  // 서버 렌더와 값이 달라지지 않게 키는 브라우저에서만 만든다. 응답(state)이 바뀔 때만 확인하고,
  // 그 응답이 폐기한 키가 현재 키일 때 한 번만 새 키로 바꾼다(새 키는 retiredKey와 달라 다시 바뀌지 않음)
  useEffect(() => {
    setRequestKey((current) => resolveNextRequestKey(current, state, createRequestKey))
  }, [state])

  function selectStatus(value: HumanReviewStatus) {
    setStatus(value)
    // 확인 중에 판정을 바꾸면 바뀐 판정으로 다시 확인받는다
    setIsConfirming(false)
  }

  const reason = REVIEW_STATUS_REASON[status]
  const isSubmitDisabled = isPending || requestKey === null
  const selectedLabel = options.find((option) => option.status === status)?.label
  return (
    <form action={formAction} className="flex flex-col gap-2 text-sm">
      <input type="hidden" name="channelId" value={channelId} />
      <input type="hidden" name="requestKey" value={requestKey ?? ''} />
      <fieldset className="flex flex-wrap gap-3">
        <legend className="sr-only">관리자 판정</legend>
        {options.map((option) => (
          <label key={option.status} className="flex items-center gap-1">
            <input
              type="radio"
              name="status"
              value={option.status}
              checked={status === option.status}
              onChange={() => selectStatus(option.status)}
            />
            {option.label}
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
      {confirmNotice && isConfirming && (
        <p role="alert" className="text-amber-700 dark:text-amber-400">
          {confirmNotice} 선택: {selectedLabel}
        </p>
      )}
      <div className="flex items-center gap-2">
        {confirmNotice && !isConfirming ? (
          <button
            type="button"
            disabled={isSubmitDisabled}
            onClick={() => setIsConfirming(true)}
            className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            판정 저장
          </button>
        ) : (
          <button
            type="submit"
            disabled={isSubmitDisabled}
            className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {formatSubmitLabel(isPending, isConfirming)}
          </button>
        )}
        {confirmNotice && isConfirming && (
          <button
            type="button"
            disabled={isPending}
            onClick={() => setIsConfirming(false)}
            className="rounded-md border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700"
          >
            돌아가기
          </button>
        )}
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

function formatSubmitLabel(isPending: boolean, isConfirming: boolean): string {
  if (isPending) return '저장 중…'
  return isConfirming ? '확인하고 저장' : '판정 저장'
}

function createRequestKey(): string {
  return crypto.randomUUID()
}
