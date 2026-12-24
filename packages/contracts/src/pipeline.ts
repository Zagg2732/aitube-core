// 관리자 잡 화면 계약: POST /admin/pipeline/jobs(제출)·GET /admin/pipeline/jobs(목록, 정렬·통계 때문에 apps/api catalog가 조립)·POST /admin/pipeline/jobs/:jobKey/retry(재시도)·GET /admin/pipeline/videos/:videoId/result(결과 상세).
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

/**
 * 목록 정렬(모두 내림차순, 값이 없는 영상은 맨 뒤, 동점은 videoId 오름차순).
 * processed = 최종 처리 시각(두 잡 중 마지막 변경, 기본) · uploaded = 영상 게시 시각 · views = 조회수 · likes = 좋아요.
 * 조회수·좋아요는 공개 피드와 같은 값(정기 갱신 통계 우선, 없으면 수집 시점 값)이다
 */
export type AdminJobSort = 'processed' | 'uploaded' | 'views' | 'likes'

/** 한 쪽의 영상 수(기본 50) */
export type AdminJobPageSize = 10 | 30 | 50 | 100

/**
 * 잡 상태(QUEUED 대기 · RUNNING 실행 중 · COMPLETED 완료 · FAILED 실패 종료 ·
 * CANCELLED 승인 취소로 대기 중에 취소됨(종료, 재시도·재전사는 FAILED와 같다))
 */
export type AdminJobState = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'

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
  /** 수집한 영상의 채널 이름. 수집하지 않은 영상이면 null */
  channelTitle: string | null
  /** 수집한 영상의 썸네일 URL. 저장된 썸네일이 없으면 null */
  thumbnailUrl: string | null
  transcribe: AdminJob
  /** 요약 잡이 아직 없으면 null */
  summarize: AdminJob | null
  /** 전사 잡의 최신 세대 리비전에서 감지한 반복. 반복이 없거나 리비전이 아직 없으면 null */
  transcriptRepetition: TranscriptRepetition | null
  /** 두 잡 중 마지막 변경 시각(ISO 8601) */
  updatedAt: string
  /** 영상 게시 시각(ISO 8601). 수집하지 않은 영상이면 null */
  publishedAt: string | null
  /** 조회수(공개 피드와 같은 값). 통계가 없으면 null */
  viewCount: number | null
  /** 좋아요 수. 통계가 없거나 비공개면 null */
  likeCount: number | null
}

/**
 * 목록 응답(GET /admin/pipeline/jobs?status=&sort=&size=&page=): 필터·정렬을 적용한 한 쪽.
 * total = 필터에 맞는 영상 수, page는 1부터. 마지막 쪽을 넘는 page는 빈 items와 total을 준다. 잘못된 쿼리는 400
 */
export interface AdminJobListResponse {
  items: AdminVideoJobs[]
  total: number
  page: number
  size: AdminJobPageSize
}

/** 재시도 응답(200): FAILED·CANCELLED 잡을 새 세대로 다시 대기시켰다 */
export interface AdminJobRetryResponse {
  jobKey: string
  generation: number
}

/**
 * 재전사 응답(200, POST /admin/pipeline/jobs/:jobKey/rerun): 끝난(COMPLETED·FAILED·CANCELLED) 전사 잡을 새 세대로 다시 대기시켰다.
 * 이전 세대 리비전은 남고, 새 전사가 완료되면 요약도 새 세대로 다시 만든다. 409 = 재전사할 수 없음(없음·진행 중·요약 잡 키·요약 진행 중)
 */
export interface AdminJobRerunResponse {
  jobKey: string
  generation: number
}

/** 전사 구간 하나(시각은 초) */
export interface AdminTranscriptSegment {
  startSec: number
  endSec: number
  text: string
}

/** 영상 결과 상세의 전사: 고른 세대의 전사 리비전 */
export interface AdminTranscriptResult {
  jobKey: string
  /** 이 응답에 실은 리비전의 세대 */
  generation: number
  /** 리비전이 있는 세대(오름차순). 세대 선택에 쓴다 */
  generations: number[]
  whisperModel: string
  language: string
  /** 리비전 저장 시각(ISO 8601) */
  createdAt: string
  segments: AdminTranscriptSegment[]
  /** 이 세대에서 감지한 반복. 정상 전사면 null(반복이면 이 세대의 요약은 만들지 않았다) */
  repetition: TranscriptRepetition | null
}

/** 요약 본문의 시각 있는 설명 한 줄(시각은 영상 시작부터 정수 초) */
export interface AdminSummaryDetail {
  startSec: number
  content: string
}

/** 요약 본문의 용어 설명 */
export interface AdminSummaryTerm {
  term: string
  description: string
}

/** 시청 포인트의 장면(시각은 정수 초) */
export interface AdminSummaryScene {
  startSec: number
  description: string
}

/** 시청 포인트: 누구에게 왜 볼 만한지와 해당 장면 */
export interface AdminSummaryWatchPoint {
  audience: string
  reason: string
  scenes: AdminSummaryScene[]
}

/** 영상 결과 상세의 요약: 고른 세대의 요약 리비전과 본문 */
export interface AdminSummaryResult {
  jobKey: string
  /** 이 응답에 실은 리비전의 세대 */
  generation: number
  /** 리비전이 있는 세대(오름차순) */
  generations: number[]
  summaryModel: string
  /** 리비전 저장 시각(ISO 8601) */
  createdAt: string
  oneLine: string
  keyPoints: string[]
  details: AdminSummaryDetail[]
  terms: AdminSummaryTerm[]
  watchPoints: AdminSummaryWatchPoint[]
  aiTech: string[]
  generalTech: string[]
}

/**
 * 영상 결과 상세(200, GET /admin/pipeline/videos/:videoId/result?transcriptGeneration=&summaryGeneration=).
 * 잡은 관리자 잡 목록과 같은 대표 잡(종류별 마지막 변경 잡)이고, 세대를 주지 않으면 각각 최신 세대다.
 * 404 = 그 영상의 전사 잡이 없음, 또는 요청한 전사·요약 세대의 리비전이 없음(메시지로 구분). 400 = videoId·세대 형식 오류
 */
export interface AdminVideoResultResponse {
  videoId: string
  /** 수집한 영상(discovery)의 제목. 수집하지 않은 영상이면 null */
  title: string | null
  /** 전사 리비전이 아직 없으면 null */
  transcript: AdminTranscriptResult | null
  /** 요약 잡이나 요약 리비전이 없으면 null */
  summary: AdminSummaryResult | null
}
