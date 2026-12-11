'use client'

import { useActionState } from 'react'
import type { JobFormAction } from '../model/job-forms'

interface JobSubmitFormProps {
  /** 제출 서버 액션(app에서 주입) */
  action: JobFormAction
}

/** 영상 링크(watch·shorts·youtu.be) 또는 영상 ID 하나를 받아 전사 잡을 제출한다 */
export function JobSubmitForm({ action }: JobSubmitFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)
  return (
    <form action={formAction} className="flex flex-col gap-2 text-sm">
      <label className="flex flex-col gap-1">
        영상 링크 또는 ID
        <input
          name="video"
          required
          placeholder="https://www.youtube.com/watch?v=…"
          className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={isPending}
          className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {isPending ? '제출 중…' : '전사 요청'}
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
