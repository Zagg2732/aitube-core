import type { ChannelCollectionFailureCode, Decision } from './discovery.js'

export type DiscoverySearchOrder = 'relevance' | 'date' | 'viewCount' | 'videoCount'
export type DiscoverySearchTopic = '/m/07c1v' | null

export interface DiscoverySearchParams {
  query: string
  order: DiscoverySearchOrder
  regionCode: string
  relevanceLanguage: string
  topicId: DiscoverySearchTopic
}

export interface DiscoverySearchRequest extends DiscoverySearchParams {
  pageToken?: string
}

export interface DiscoverySearchDefaultsResponse extends DiscoverySearchParams {
  orders: readonly DiscoverySearchOrder[]
  topicIds: readonly DiscoverySearchTopic[]
}

export interface DiscoverySearchResponse {
  searchCount: number
  uniqueChannelCount: number
  evaluatedCount: number
  counts: Record<Decision, number>
  /** 더 최근 수집본 때문에 건너뛴 후보를 제외한 실제 저장 건수 */
  written: number
  nextPageToken: string | null
  estimatedQuotaUnits: number
}

/** YouTube가 검색 페이지 토큰을 거부하면 409. 웹은 저장한 토큰을 버리고 첫 페이지부터 시작한다. */
export interface DiscoveryPageTokenExpiredResponse {
  code: 'PAGE_TOKEN_EXPIRED'
  message: string
}

export interface DiscoveryUploadsResponse {
  targetCount: number
  succeeded: number
  failures: { channelId: string; reason: string }[]
  videoCount: number
  calls: number
  estimatedQuotaUnits: number
  quotaStop: { message: string; at: number } | null
}

export interface ApprovedChannelCollectionsResponse {
  items: ApprovedChannelCollectionResult[]
}

export type ApprovedChannelCollectionResult = { channelId: string; videoCount: number } & (
  | { status: 'collected' | 'busy' | 'not_approved' | 'channel_missing' }
  | { status: 'failed'; code: ChannelCollectionFailureCode }
)
