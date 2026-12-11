'use client'

import { useActionState } from 'react'
import { JOB_RETRY_FORM_ID, type JobFormAction } from '../model/job-forms'

interface JobRetryResultProps {
  /** 재시도 서버 액션(app에서 주입) */
  action: JobFormAction
}

/**
 * 목록 수준 재시도 폼과 결과 문구. 행의 버튼(form 속성)이 jobKey를 담아 이 폼으로 제출한다.
 * 스크린 리더가 바뀐 내용을 읽도록 status·alert 영역은 결과 전에도 비워 둔 채 그린다
 */
export function JobRetryResult({ action }: JobRetryResultProps) {
  const [state, formAction, isPending] = useActionState(action, undefined)
  const successMessage = state?.ok ? state.message : ''
  return (
    <form id={JOB_RETRY_FORM_ID} action={formAction} className="text-sm">
      <p role="status" className="text-zinc-500">
        {isPending ? '재시도 중…' : successMessage}
      </p>
      <p role="alert" className="text-red-600">
        {!isPending && state && !state.ok ? state.message : ''}
      </p>
    </form>
  )
}
