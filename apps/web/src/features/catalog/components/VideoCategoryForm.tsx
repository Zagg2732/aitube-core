'use client'

import { useActionState, useState } from 'react'
import { ActionFeedback } from '@/components/ActionFeedback'
import { CATEGORY_LABELS, type VideoCategory } from '../model/video-category'
import type { VideoCategoryFormState } from '../model/video-category-form'

type SaveCategoryAction = (
  state: VideoCategoryFormState | undefined,
  formData: FormData,
) => Promise<VideoCategoryFormState>

interface VideoCategoryFormProps {
  category: VideoCategory | null
  action: SaveCategoryAction
}

export function VideoCategoryForm({ category, action }: VideoCategoryFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)
  const [draftCategory, setDraftCategory] = useState<string>()
  const selected = draftCategory ?? category ?? ''

  return (
    <form action={formAction} className="flex flex-col gap-1">
      <label className="flex flex-col gap-1">
        새 분류
        <select
          name="category"
          value={selected}
          onChange={(event) => setDraftCategory(event.currentTarget.value)}
          disabled={isPending}
          className="rounded-md border border-zinc-300 px-2 py-1 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="" disabled>
            선택
          </option>
          {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        disabled={isPending || selected === ''}
        className="self-start rounded-md border border-zinc-300 px-2 py-1 disabled:opacity-50 dark:border-zinc-700"
      >
        저장
      </button>
      <ActionFeedback state={state} isPending={isPending} pendingMessage="분류 저장 중…" />
    </form>
  )
}
