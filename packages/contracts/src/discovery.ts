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

/** 채널의 최근 업로드 1편(playlistItems.list 저장본에서 추림) */
export interface RecentVideo {
  videoId: string
  title: string
  description: string
  publishedAt: string | null
  thumbnailUrl: string | null
}

/** 프리뷰 화면의 채널 1개 = 1차 필터 결과 + 최근 영상(최대 10편, 최신순) */
export interface DiscoveryPreviewChannel extends ChannelEvaluation {
  recentVideos: RecentVideo[]
}

export interface DiscoveryPreviewResponse {
  ruleVersion: 'v1'
  evaluatedAt: string
  totalSearchItems: number
  uniqueChannelCount: number
  duplicateChannelCount: number
  missingChannelIds: string[]
  summary: { total: number; pass: number; review: number; reject: number }
  channels: DiscoveryPreviewChannel[]
}
