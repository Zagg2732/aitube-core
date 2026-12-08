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
