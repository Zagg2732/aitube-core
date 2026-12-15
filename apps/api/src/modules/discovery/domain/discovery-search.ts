import type {
  DiscoverySearchOrder,
  DiscoverySearchParams,
  DiscoverySearchTopic,
} from '@aitube/contracts'

export const DISCOVERY_SEARCH_ORDERS = [
  'relevance',
  'date',
  'viewCount',
  'videoCount',
] as const satisfies readonly DiscoverySearchOrder[]

export const DISCOVERY_SEARCH_TOPICS = [
  '/m/07c1v',
  null,
] as const satisfies readonly DiscoverySearchTopic[]

export const DISCOVERY_SEARCH_DEFAULTS = {
  query:
    '"AI 개발"|"LLM 개발"|"인공지능"|"랭체인"|"AI 에이전트"|"클로드" -부업 -수익화 -음악 -Tamil -Hindi',
  order: 'relevance',
  regionCode: 'KR',
  relevanceLanguage: 'ko',
  topicId: '/m/07c1v',
} as const satisfies DiscoverySearchParams
