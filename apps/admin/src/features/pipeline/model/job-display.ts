import type { AdminJob, AdminJobState, AdminVideoJobs } from '@aitube/contracts'

const JOB_STATE_LABELS: Record<AdminJobState, string> = {
  QUEUED: '대기',
  RUNNING: '실행 중',
  COMPLETED: '완료',
  FAILED: '실패',
  CANCELLED: '취소됨',
}
const FINISHED_STATES: readonly AdminJobState[] = ['COMPLETED', 'FAILED', 'CANCELLED']

/** 상태·세대·시도 횟수를 한 줄로. 1세대는 세대를 생략한다(예: "완료 · 시도 1회", "완료 · 2차 · 시도 1회") */
export function formatJobState(job: AdminJob): string {
  const state = JOB_STATE_LABELS[job.state]
  const attempt = `시도 ${job.attempt}회`
  return job.generation === 1
    ? `${state} · ${attempt}`
    : `${state} · ${job.generation}차 · ${attempt}`
}

/** 실패 kind와 단계(있으면)를 한 줄로. 실패가 아니면 빈 문자열 */
export function formatJobFailure(job: AdminJob): string {
  if (job.failureKind === null) return ''
  return job.failureStage === null ? job.failureKind : `${job.failureKind} · ${job.failureStage}`
}

/**
 * 재전사 버튼을 보일지. 서버가 409로 거절하는 조건(끝나지 않은 전사, 대기·실행 중인 요약)과 같게 맞춰
 * 누르면 거절될 버튼을 감춘다. 최종 판정은 서버가 한다
 */
export function canRerunTranscribe(
  item: Pick<AdminVideoJobs, 'transcribe' | 'summarize'>,
): boolean {
  const isTranscribeFinished = FINISHED_STATES.includes(item.transcribe.state)
  const isSummarizeActive =
    item.summarize !== null && !FINISHED_STATES.includes(item.summarize.state)
  return isTranscribeFinished && !isSummarizeActive
}
