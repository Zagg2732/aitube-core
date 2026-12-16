interface ActionFeedbackProps {
  state: { ok: boolean; message: string } | undefined
  isPending: boolean
  pendingMessage: string
}

/** 상태가 바뀌면 스크린 리더가 읽을 수 있도록 빈 결과 영역도 렌더한다. */
export function ActionFeedback({ state, isPending, pendingMessage }: ActionFeedbackProps) {
  const successMessage = state?.ok ? state.message : ''
  return (
    <>
      <p role="status" className="text-zinc-500">
        {isPending ? pendingMessage : successMessage}
      </p>
      <p role="alert" className="text-red-600">
        {!isPending && state && !state.ok ? state.message : ''}
      </p>
    </>
  )
}
