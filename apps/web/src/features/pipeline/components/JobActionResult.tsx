'use client'

import { useActionState } from 'react'
import type { JobFormAction } from '../model/job-forms'

interface JobActionResultProps {
  /** 행의 버튼이 form 속성으로 가리키는 폼 id */
  formId: string
  /** 재시도·재전사 서버 액션(app에서 주입) */
  action: JobFormAction
  /** 제출 중 status 문구 */
  pendingMessage: string
}

/**
 * 목록 수준 행 작업(재시도·재전사) 폼과 결과 문구. 행의 버튼(form 속성)이 jobKey를 담아 이 폼으로 제출한다.
 * 스크린 리더가 바뀐 내용을 읽도록 status·alert 영역은 결과 전에도 비워 둔 채 그린다
 */
export function JobActionResult({ formId, action, pendingMessage }: JobActionResultProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)
  const successMessage = state?.ok ? state.message : ''
  return (
    <form id={formId} action={formAction} className="text-sm">
      <p role="status" className="text-zinc-500">
        {isPending ? pendingMessage : successMessage}
      </p>
      <p role="alert" className="text-red-600">
        {!isPending && state && !state.ok ? state.message : ''}
      </p>
    </form>
  )
}
