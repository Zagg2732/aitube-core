'use client'

import { useActionState, useState } from 'react'
import { ActionFeedback } from '@/components/ActionFeedback'
import {
  FEATURED_REASON_MAX_LENGTH,
  type FeaturedVideoFormAction,
} from '../model/featured-video-form'

interface FeaturedVideoFormProps {
  action: FeaturedVideoFormAction
  currentFeatured: { reasonText: string | null } | null
}

export function FeaturedVideoForm({ action, currentFeatured }: FeaturedVideoFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)
  const [draftReason, setDraftReason] = useState<string>()

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="font-medium">추천으로 지정</h2>
      {currentFeatured && <p className="text-sm font-medium">현재 추천 중</p>}
      <form action={formAction} className="flex flex-col gap-2 text-sm">
        <label className="flex flex-col gap-1">
          추천 사유 (선택)
          <textarea
            name="reasonText"
            rows={3}
            maxLength={FEATURED_REASON_MAX_LENGTH}
            value={draftReason ?? currentFeatured?.reasonText ?? ''}
            onChange={(event) => setDraftReason(event.currentTarget.value)}
            className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>
        <button
          type="submit"
          disabled={isPending}
          className="self-start rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          추천 지정
        </button>
        <ActionFeedback state={state} isPending={isPending} pendingMessage="추천 지정 중…" />
      </form>
    </section>
  )
}
