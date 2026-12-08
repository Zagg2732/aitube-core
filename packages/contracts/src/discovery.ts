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
  /** 최신 관리자 판정. 기록이 없으면 null(미검토). 자동 1차 필터 결과(decision)와 별개다 */
  humanReview: HumanReview | null
  /** 이 채널의 관리자 판정 이력 건수(0이면 이력 없음) */
  humanReviewCount: number
}

/** 관리자 판정: 승인·보류·거절. 승인은 판정 기록일 뿐 카탈로그 등록이 아니다 */
export type HumanReviewStatus = 'approved' | 'on_hold' | 'rejected'

/** 사전 정의 사유(상태별): 승인 주제 적합, 보류 추가 확인 필요, 거절 주제 불일치 */
export type HumanReviewReason = 'TOPIC_FIT' | 'NEEDS_MORE_CHECK' | 'TOPIC_MISMATCH'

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
