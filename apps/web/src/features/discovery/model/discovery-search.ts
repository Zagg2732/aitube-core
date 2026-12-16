import type {
  DiscoverySearchOrder,
  DiscoverySearchParams,
  DiscoverySearchRequest,
  DiscoverySearchResponse,
  DiscoverySearchTopic,
} from '@aitube/contracts'
import { DECISION_TABS } from './decision-tabs'

export interface StoredSearchPage {
  params: DiscoverySearchParams
  date: string
  token: string | null
  pageCount: number
}

const SEARCH_PAGE_SIZE = 50

export const SEARCH_ORDER_LABELS: Record<DiscoverySearchOrder, string> = {
  relevance: '관련성',
  date: '최신순',
  viewCount: '조회수',
  videoCount: '영상 수',
}

export const SEARCH_TOPIC_LABELS: Record<NonNullable<DiscoverySearchTopic>, string> = {
  '/m/07c1v': '기술',
}

export const SEARCH_COPY = {
  heading: '채널 발굴',
  query: '검색어',
  order: '정렬',
  topic: '주제',
  noTopic: '지정 없음',
  region: '지역',
  language: '언어',
  first: `채널 ${SEARCH_PAGE_SIZE}개 수집`,
  more: '더 수집하기',
  pending: '채널 수집 중…',
  quota: '예상 쿼터 약 101 units/클릭',
  expired: '검색이 만료되었습니다. 처음부터 다시 수집하세요',
  invalid: '검색 조건을 확인하세요.',
  lastPage:
    'YouTube가 다음 페이지를 주지 않아 이 검색 조건으로는 더 수집할 수 없습니다. 검색어나 정렬을 바꾸면 새로 검색합니다.',
}

export const SEARCH_PAGE_STORAGE_KEY = 'aitube.discovery.search-page'

export function parseDiscoverySearchRequest(input: unknown): DiscoverySearchRequest | null {
  if (typeof input !== 'object' || input === null) return null

  const { query, order, regionCode, relevanceLanguage, topicId, pageToken } = input as Record<
    string,
    unknown
  >
  if (
    typeof query !== 'string' ||
    !isSearchOrder(order) ||
    typeof regionCode !== 'string' ||
    typeof relevanceLanguage !== 'string' ||
    !isSearchTopic(topicId) ||
    (pageToken !== undefined && typeof pageToken !== 'string')
  ) {
    return null
  }
  return {
    query,
    order,
    regionCode,
    relevanceLanguage,
    topicId,
    ...(pageToken === undefined ? {} : { pageToken }),
  }
}

export function formatLocalDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function millisecondsUntilLocalMidnight(now: Date): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return midnight.getTime() - now.getTime()
}

export function parseStoredSearchPage(raw: string | null): StoredSearchPage | null {
  if (raw === null) return null
  try {
    const entry: unknown = JSON.parse(raw)
    if (typeof entry !== 'object' || entry === null) return null
    const { params, date, token, pageCount } = entry as Record<string, unknown>
    const search = parseDiscoverySearchRequest(params)
    if (
      search === null ||
      typeof date !== 'string' ||
      !(token === null || (typeof token === 'string' && token.length > 0)) ||
      typeof pageCount !== 'number' ||
      !Number.isSafeInteger(pageCount) ||
      pageCount < 1
    ) {
      return null
    }
    return { params: search, date, token, pageCount }
  } catch {
    return null
  }
}

export function findCurrentSearchPage(
  page: StoredSearchPage | null,
  params: DiscoverySearchParams,
  today: string,
): StoredSearchPage | null {
  if (
    page?.date === today &&
    page.params.query === params.query &&
    page.params.order === params.order &&
    page.params.regionCode === params.regionCode &&
    page.params.relevanceLanguage === params.relevanceLanguage &&
    page.params.topicId === params.topicId
  ) {
    return page
  }
  return null
}

export function findNextSearchPage(
  token: string | null,
  previousPage: StoredSearchPage | null,
  params: DiscoverySearchParams,
  requestDate: string,
  today: string,
): StoredSearchPage | null {
  if (requestDate !== today) return null
  return { params, date: requestDate, token, pageCount: (previousPage?.pageCount ?? 0) + 1 }
}

export function formatSearchPageProgress(page: StoredSearchPage): string {
  const estimatedResults = page.pageCount * SEARCH_PAGE_SIZE
  return `이 검색에서 ${page.pageCount}페이지(약 ${estimatedResults}건) 받음`
}

export function formatDiscoverySearchSummary(result: DiscoverySearchResponse): string {
  const decisions = DECISION_TABS.map(
    ({ decision, label }) => `${label} ${result.counts[decision]}건`,
  )
  return [
    `검색 결과 ${result.searchCount}건`,
    `고유 채널 ${result.uniqueChannelCount}개`,
    `판정 ${result.evaluatedCount}건 (${decisions.join(', ')})`,
    `신규·갱신 합계 ${result.written}건`,
    `사용 쿼터(추정) ${result.estimatedQuotaUnits} units`,
  ].join(' · ')
}

function isSearchOrder(value: unknown): value is DiscoverySearchOrder {
  return typeof value === 'string' && Object.hasOwn(SEARCH_ORDER_LABELS, value)
}

function isSearchTopic(value: unknown): value is DiscoverySearchTopic {
  return value === null || (typeof value === 'string' && Object.hasOwn(SEARCH_TOPIC_LABELS, value))
}
