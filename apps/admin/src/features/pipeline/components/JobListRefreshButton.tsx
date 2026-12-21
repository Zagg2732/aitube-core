'use client'

import { useRouter } from 'next/navigation'
import { useTransition } from 'react'

/** 잡 목록 새로고침(폴링 없음). 현재 경로의 서버 렌더를 다시 받아 목록을 다시 조회한다 */
export function JobListRefreshButton() {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() => startTransition(() => router.refresh())}
      className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700"
    >
      {isPending ? '새로고침 중…' : '새로고침'}
    </button>
  )
}
