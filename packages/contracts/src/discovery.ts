// GET /admin/discovery/preview 응답 계약. apps/api가 만들고 apps/web /admin/discovery가 소비한다.

export type Decision = 'pass' | 'review' | 'reject'

export type Reason =
  // reject
  | 'NO_UPLOADS_PLAYLIST'
  | 'NO_VIDEOS'
  | 'SUBSCRIBER_COUNT_HIDDEN'
  | 'SUBSCRIBER_BELOW_THRESHOLD'
  // review
  | 'LOW_VIDEO_COUNT'
  | 'WEAK_AI_SIGNAL'
  | 'INSTITUTION_TITLE_HINT'
  // pass
  | 'MEETS_SUBSCRIBER_THRESHOLD'
  | 'HAS_UPLOADS_PLAYLIST'
  | 'AI_TOPIC_MATCHED'

export type CategoryHint = 'ai_dev' | 'ai_trend'

export type SubscriberTier = 'hidden' | 'under_1k' | '1k_to_10k' | '10k_to_100k' | '100k_plus'

/** 판정에 쓰지 않는 참고용 메타 플래그(감점 없음) */
export type Flag =
  | 'KOREAN_METADATA'
  | 'NON_KOREAN_METADATA'
  | 'COUNTRY_MISSING'
  | 'EMPTY_DESCRIPTION'
  | 'INSTITUTION_TITLE_HINT'

export interface ChannelSignals {
  categoryHints: CategoryHint[]
  matchedKeywords: string[]
  subscriberTier: SubscriberTier
  flags: Flag[]
}

export interface ChannelEvaluation {
  channelId: string
  title: string
  customUrl: string | null
  thumbnailUrl: string | null
  description: string
  publishedAt: string | null
  country: string | null
  defaultLanguage: string | null
  subscriberCount: number | null
  hiddenSubscriberCount: boolean
  videoCount: number | null
  viewCount: number | null
  uploadsPlaylistId: string | null
  decision: Decision
  reasons: Reason[]
  signals: ChannelSignals
}

/** 채널의 최근 업로드 1편(playlistItems.list 응답에서 추림) */
export interface RecentVideo {
  videoId: string
  title: string
  description: string
  publishedAt: string | null
  thumbnailUrl: string | null
}

/**
 * 프리뷰 화면의 채널 1개 = 저장된 1차 필터 결과 + 채널별 판정·수집 시각 + 최근 영상(최대 10편, 최신순).
 * 시각은 ISO 8601 문자열. REJECT 채널의 recentVideos는 항상 빈 배열.
 */
export interface DiscoveryPreviewChannel extends ChannelEvaluation {
  /** 이 판정을 만든 필터 규칙 버전 */
  ruleVersion: string
  /** 판정 시각(수집 또는 재평가) */
  evaluatedAt: string
  /** channels.list로 채널 정보를 마지막으로 받은 시각 */
  lastFetchedAt: string
  recentVideos: RecentVideo[]
  /**
   * 현재 관리자 판정(최신 판정). 기록이 없거나 최신 기록이 심사 초기화(reset)면 null(미검토).
   * 자동 1차 필터 결과(decision)와 별개다
   */
  humanReview: HumanVerdictReview | null
  /** 이 채널의 관리자 판정 이력 건수(0이면 이력 없음) */
  humanReviewCount: number
}

/** 관리자 판정 결과: 승인·보류·거절 */
export type HumanReviewVerdict = 'approved' | 'on_hold' | 'rejected'

/**
 * 관리자 판정 기록 상태: 판정 결과 + 심사 초기화(reset). reset이 최신이면 판정이 없는 채널과 같다(2차 심사 대기).
 * 기록은 append-only라 reset도 이력에 남는다
 */
export type HumanReviewStatus = HumanReviewVerdict | 'reset'

/** 사전 정의 사유(상태별): 승인 주제 적합, 보류 추가 확인 필요, 거절 주제 불일치, 초기화 재심사 필요 */
export type HumanReviewReason =
  | 'TOPIC_FIT'
  | 'NEEDS_MORE_CHECK'
  | 'TOPIC_MISMATCH'
  | 'NEEDS_RE_REVIEW'

/** 관리자 판정 1건(이력의 한 행). 시각은 ISO 문자열 */
export interface HumanReview {
  status: HumanReviewStatus
  reasonCode: HumanReviewReason | null
  /** 관리자가 직접 작성한 사유(앞뒤 공백 제거) */
  reasonText: string | null
  /** 저장한 관리자(서버 인증 정보에서 얻은 값) */
  reviewedBy: string
  reviewedAt: string
}

/** 현재 판정(최신 기록이 판정 결과일 때). 프리뷰의 humanReview */
export interface HumanVerdictReview extends HumanReview {
  status: HumanReviewVerdict
}

/** POST /admin/discovery/channels/:channelId/review 본문. 사유 코드·직접 작성 사유 중 하나 이상 필요 */
export interface HumanReviewRequest {
  /** 요청마다 새 UUID. 같은 키·같은 입력의 재전송은 기존 기록을 돌려준다 */
  requestKey: string
  status: HumanReviewStatus
  reasonCode?: HumanReviewReason | null
  reasonText?: string | null
}

/** GET /admin/discovery/channels/:channelId/reviews 응답: 판정 이력 최신순(최대 100건) */
export interface HumanReviewHistoryResponse {
  channelId: string
  items: HumanReview[]
}

/** 판정 저장 응답 */
export interface HumanReviewResult extends HumanReview {
  channelId: string
  requestKey: string
}

/** POST /admin/discovery/channels/manual */
export interface ManualChannelRequest {
  input: string
  note?: string
  confirmRejected?: boolean
}

export interface ManualChannelResponse {
  result: 'approved' | 'already_approved'
  channelId: string
  title: string
}

/** 직접 추가 409 응답 */
export interface ManualChannelRejectedResponse {
  code: 'PREVIOUSLY_REJECTED'
  channelId: string
  title: string
}

/**
 * 채널 정보(승인 당시 사본과 현재 값의 공통 형태). channel_candidates의 표시 필드.
 * lastFetchedAt = channels.list로 이 채널 정보를 받은 시각(ISO)
 */
export interface ChannelProfile {
  title: string
  customUrl: string | null
  thumbnailUrl: string | null
  subscriberCount: number | null
  hiddenSubscriberCount: boolean
  videoCount: number | null
  viewCount: number | null
  country: string | null
  description: string
  lastFetchedAt: string
}

/** 승인 채널 1개: 현재 판정이 승인인 채널 */
export interface ApprovedChannel {
  channelId: string
  /** 현재 승인 판정 시각(재승인이면 마지막 승인) */
  approvedAt: string
  /** 승인한 관리자 */
  approvedBy: string
  /** 승인 당시 채널 정보 사본(이후 바뀌지 않음). 사본 저장 전 승인 기록이면 null */
  snapshot: ChannelProfile | null
  /** 현재 채널 정보(재수집으로 바뀔 수 있음) */
  current: ChannelProfile
  /** 현재 승인 이후의 마지막 영상 수집 상태(수집 전이면 승인 예약 상태). 수집 기능 도입 전 승인이면 null */
  collection: ChannelCollectionStatus | null
  /** 이 채널에서 수집한 영상(모든 승인 회차)의 잡 진행 집계 */
  progress: ChannelCollectionProgress
}

/**
 * 채널 수집 상태. scheduled = 승인 예약 대기(승인 5분 뒤 실행), running = 수집 중, collected = 수집·잡 생성 완료,
 * failed = 실패(YouTube 호출은 재시도를 다 쓴 뒤), skipped = 예약 실행 전에 판정이 바뀌었거나 실행 때 승인 상태가 아니어서 건너뜀
 */
export type ChannelCollectionState = 'scheduled' | 'running' | 'collected' | 'failed' | 'skipped'

/** 수집을 부른 쪽: 승인 뒤 5분 예약, 관리자 수동 수집, 정해진 시각의 정기 수집(Asia/Seoul 하루 6회) */
export type ChannelCollectionReason = 'approval_schedule' | 'manual' | 'scheduled'

/** 수집 실패 코드(원본 오류·키는 싣지 않는다). interrupted = 수집 중 프로세스가 끝나 마치지 못함 */
export type ChannelCollectionFailureCode =
  | 'api_key_missing'
  | 'quota_exceeded'
  | 'youtube_api_error'
  | 'raw_log_save_failed'
  | 'db_write_failed'
  | 'interrupted'
  | 'unexpected'

export interface ChannelCollectionStatus {
  state: ChannelCollectionState
  /** 수집을 부른 쪽. 아직 실행 전인 예약(scheduled·skipped 예약)은 approval_schedule */
  reason: ChannelCollectionReason
  /** scheduled: 실행 예정 시각, running: 시작 시각, 그 밖: 끝난 시각(ISO 8601) */
  at: string
  /** 그 수집에서 YouTube 호출을 다시 시도한 횟수 */
  retryCount: number
  /** 실패 코드. failed가 아니면 null */
  failureCode: ChannelCollectionFailureCode | null
  /** 수집해 고른 영상 수. collected가 아니면 null */
  videoCount: number | null
}

/**
 * 수집 영상의 잡 집계(영상 수). 전사·요약 각각 관리자 잡 목록과 같은 대표 잡(종류별 마지막 변경 잡)의 상태로 센다.
 * failed·cancelled는 전사·요약 중 하나라도 그 상태인 영상이다
 */
export interface ChannelCollectionProgress {
  collectedCount: number
  transcribedCount: number
  summarizedCount: number
  failedCount: number
  cancelledCount: number
}

/** GET /admin/discovery/channels/approved 응답: 최신 승인순 */
export interface ApprovedChannelListResponse {
  items: ApprovedChannel[]
}

/** 저장된 발굴 후보 전체(DB). 실행 단위 통계는 담지 않는다. */
export interface DiscoveryPreviewResponse {
  summary: { total: number; pass: number; review: number; reject: number }
  channels: DiscoveryPreviewChannel[]
}

export interface RawLogSummary {
  id: string
  resource: string
  status: number
  ok: boolean
  fetchedAt: string
  expiresAt: string
  durationMs: number
  bodyReadError?: string
}

export interface RawLogListResponse {
  entityId: string
  items: RawLogSummary[]
}

export interface RawLogDetail extends RawLogSummary {
  params: Record<string, string>
  body: unknown
}
