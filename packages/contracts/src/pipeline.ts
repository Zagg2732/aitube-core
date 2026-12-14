// 관리자 잡 화면 계약: POST /admin/pipeline/jobs(제출)·GET /admin/pipeline/jobs(목록)·POST /admin/pipeline/jobs/:jobKey/retry(재시도).
// apps/api가 만들고 apps/web 관리자 잡 화면이 소비한다.

/** 전사 잡 제출 본문(transcribe만). 형식 검증은 apps/api SubmitJobBody가 맡는다 */
export interface SubmitJobRequest {
  /** YouTube 영상 ID(11자) */
  videoId: string
  /** Whisper 모델 이름(예: large-v3) */
  whisperModel: string
}

/** 제출 결과. created = 이번 요청이 잡을 새로 만듦(201), false = 같은 job_key 잡이 이미 있음(200) */
export interface SubmitJobResponse {
  jobKey: string
  created: boolean
}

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
  /** 실행 세대(1부터). 재시도·재전사·요약 재생성마다 1씩 오른다 */
  generation: number
  /** 현재 세대의 claim 횟수(재시도하면 0부터 다시 센다) */
  attempt: number
  /** FAILED일 때만 값이 있다(@aitube/job-contracts JOB_FAILURE_KINDS) */
  failureKind: string | null
  /** FAILED이고 단계가 있는 실패일 때만 값이 있다(JOB_FAILURE_STAGES) */
  failureStage: string | null
}

/**
 * 전사 반복(whisper가 같은 문장·어구를 되풀이한 구간) 중 처음 감지된 구간. 감지되면 그 전사의 요약 잡을 만들지 않는다.
 * 시각은 초, firstSegmentIndex는 전사 segments의 0부터 센 위치, repeats는 연속 반복 횟수다
 */
export interface TranscriptRepetition {
  startSec: number
  endSec: number
  firstSegmentIndex: number
  repeats: number
}

/** 목록 한 행: 영상 1개 */
export interface AdminVideoJobs {
  videoId: string
  /** 수집한 영상(discovery)의 제목. 수집하지 않은 영상이면 null */
  title: string | null
  transcribe: AdminJob
  /** 요약 잡이 아직 없으면 null */
  summarize: AdminJob | null
  /** 전사 잡의 최신 세대 리비전에서 감지한 반복. 반복이 없거나 리비전이 아직 없으면 null */
  transcriptRepetition: TranscriptRepetition | null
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

/**
 * 재전사 응답(200, POST /admin/pipeline/jobs/:jobKey/rerun): 끝난(COMPLETED·FAILED) 전사 잡을 새 세대로 다시 대기시켰다.
 * 이전 세대 리비전은 남고, 새 전사가 완료되면 요약도 새 세대로 다시 만든다. 409 = 재전사할 수 없음(없음·진행 중·요약 잡 키·요약 진행 중)
 */
export interface AdminJobRerunResponse {
  jobKey: string
  generation: number
}
