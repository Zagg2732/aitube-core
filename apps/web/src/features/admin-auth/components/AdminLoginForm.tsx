'use client'

import { useActionState } from 'react'
import { CREDENTIAL_MAX_LENGTH, type LoginFormState } from '../model/login-form'

interface AdminLoginFormProps {
  /** 로그인 서버 액션(app에서 주입) */
  action: (state: LoginFormState, formData: FormData) => Promise<LoginFormState>
}

const INPUT_CLASS_NAME =
  'rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900'

export function AdminLoginForm({ action }: AdminLoginFormProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)

  return (
    <form action={formAction} className="flex w-full max-w-sm flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm">
        아이디
        <input
          name="username"
          autoComplete="username"
          required
          maxLength={CREDENTIAL_MAX_LENGTH}
          className={INPUT_CLASS_NAME}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        비밀번호
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={CREDENTIAL_MAX_LENGTH}
          className={INPUT_CLASS_NAME}
        />
      </label>
      {state && (
        <p role="alert" className="text-sm text-red-600">
          {state.message}
        </p>
      )}
      <button
        type="submit"
        disabled={isPending}
        className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        {isPending ? '로그인 중…' : '로그인'}
      </button>
    </form>
  )
}
