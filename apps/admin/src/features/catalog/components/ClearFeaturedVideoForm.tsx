'use client'

import { useActionState } from 'react'
import { ActionFeedback } from '@/components/ActionFeedback'
import type { FeaturedVideoFormAction } from '../model/featured-video-form'

interface ClearFeaturedVideoFormProps {
  action: FeaturedVideoFormAction
  hasFeaturedVideo: boolean
}

export function ClearFeaturedVideoForm({ action, hasFeaturedVideo }: ClearFeaturedVideoFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)

  return (
    <form action={formAction} className="text-sm">
      {hasFeaturedVideo && (
        <button
          type="submit"
          disabled={isPending}
          className="rounded-md border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700"
        >
          추천 해제
        </button>
      )}
      <ActionFeedback state={state} isPending={isPending} pendingMessage="추천 해제 중…" />
    </form>
  )
}
