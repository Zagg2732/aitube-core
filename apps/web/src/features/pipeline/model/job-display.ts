import type { AdminJob, AdminJobState } from '@aitube/contracts'

export const JOB_STATE_LABELS: Record<AdminJobState, string> = {
  QUEUED: '대기',
  RUNNING: '실행 중',
  COMPLETED: '완료',
  FAILED: '실패',
}

/** 실패 kind와 단계(있으면)를 한 줄로. 실패가 아니면 빈 문자열 */
export function formatJobFailure(job: AdminJob): string {
  if (job.failureKind === null) return ''
  return job.failureStage === null ? job.failureKind : `${job.failureKind} · ${job.failureStage}`
}
