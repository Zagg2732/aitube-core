'use client'

import { useActionState } from 'react'
import { ActionFeedback } from '@/components/ActionFeedback'
import type { ManualChannelFormState } from '../model/manual-channel-form'

interface ManualChannelFormProps {
  action: (
    state: ManualChannelFormState | undefined,
    form: FormData,
  ) => Promise<ManualChannelFormState>
}

const NOTE_MAX_LENGTH = 1000

export function ManualChannelForm({ action }: ManualChannelFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)

  return (
    <div className="flex flex-col gap-2 text-sm">
      <form action={formAction} className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-56 flex-1 flex-col gap-1">
          채널 핸들·ID·URL
          <input name="input" required className="rounded-md border border-zinc-400 px-2 py-1" />
        </label>
        <label className="flex min-w-40 flex-1 flex-col gap-1">
          메모 (선택)
          <input
            name="note"
            maxLength={NOTE_MAX_LENGTH}
            className="rounded-md border border-zinc-400 px-2 py-1"
          />
        </label>
        <button
          type="submit"
          disabled={isPending}
          className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          추가
        </button>
      </form>
      <ActionFeedback
        state={state}
        isPending={isPending}
        pendingMessage="채널을 확인하는 중입니다."
      />
      {state?.confirmation && (
        <form action={formAction}>
          <input type="hidden" name="input" value={state.confirmation.input} />
          <input type="hidden" name="note" value={state.confirmation.note ?? ''} />
          <input type="hidden" name="confirmRejected" value="true" />
          <button
            type="submit"
            disabled={isPending}
            className="rounded-md border border-zinc-400 px-3 py-1 disabled:opacity-50"
          >
            승인으로 변경
          </button>
        </form>
      )}
    </div>
  )
}
