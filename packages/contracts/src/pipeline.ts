// 관리자 잡 화면 계약: GET /admin/pipeline/jobs(목록)·POST /admin/pipeline/jobs/:jobKey/retry(재시도).
// apps/api가 만들고 apps/web 관리자 잡 화면이 소비한다.

/**
 * 목록 필터. all = 전체, active = 대표 잡이 QUEUED·RUNNING인 영상, failed = 대표 잡이 FAILED인 영상.
 * active·failed는 영상의 종류별 최신 잡(대표 전사·요약, 행에 보이는 두 잡) 상태로 판정하고, 요약 모델을 바꿔 남은 예전 모델 잡은 제외한다.
 */
export type AdminJobFilter = 'all' | 'active' | 'failed'

/** 잡 상태(QUEUED 대기 · RUNNING 실행 중 · COMPLETED 완료 · FAILED 실패 종료) */
export type AdminJobState = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'

/** 영상의 잡 하나(종류별 마지막 변경 잡) */
export interface AdminJob {
  jobKey: string
  state: AdminJobState
  /** 현재 세대의 claim 횟수(재시도하면 0부터 다시 센다) */
  attempt: number
  /** FAILED일 때만 값이 있다(@aitube/job-contracts JOB_FAILURE_KINDS) */
  failureKind: string | null
  /** FAILED이고 단계가 있는 실패일 때만 값이 있다(JOB_FAILURE_STAGES) */
  failureStage: string | null
}

/** 목록 한 행: 영상 1개 */
export interface AdminVideoJobs {
  videoId: string
  /** 수집한 영상(discovery)의 제목. 수집하지 않은 영상이면 null */
  title: string | null
  transcribe: AdminJob
  /** 요약 잡이 아직 없으면 null */
  summarize: AdminJob | null
  /** 두 잡 중 마지막 변경 시각(ISO 8601) */
  updatedAt: string
}

/** 목록 응답: 마지막 변경 시각 최신순 최대 50건 */
export interface AdminJobListResponse {
  items: AdminVideoJobs[]
}

/** 재시도 응답(200): 새 세대로 다시 대기한 잡 */
export interface AdminJobRetryResponse {
  jobKey: string
  generation: number
}
