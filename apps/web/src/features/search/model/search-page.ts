// 공개 검색 화면의 검색어·메타데이터·결과 링크. 검색어(q)는 URL(신뢰 경계)에서 받아 다듬은 뒤 api 쿼리와 화면에 쓴다.
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { formatTimestamp } from '@/lib/format-timestamp'
import { toVideoTimeHref } from '@/lib/video-href'

/** 검색 화면 메타데이터: 제목에 검색어를 싣고, 검색 결과는 색인하지 않게 한다 */
export interface SearchMetadata {
  title: string
  robots: { index: false }
}

export const SEARCH_PAGE_PATH = '/search'
/** api가 받는 검색어 최대 길이(GET /search의 q, 앞뒤 공백을 지운 뒤) */
export const SEARCH_QUERY_MAX_LENGTH = 100

const MS_PER_SECOND = 1000
const SEARCH_TITLE = '검색'
const SITE_TITLE_SUFFIX = ' — aitube'
const HTTPS_PROTOCOL = 'https:'
/** 잠시 뒤 다시 하면 되는 거절: 요청 속도 제한 429, 동시 실행 한도 초과 503 */
const RETRY_LATER_STATUSES: ReadonlySet<number> = new Set([
  HttpStatus.TOO_MANY_REQUESTS,
  HttpStatus.SERVICE_UNAVAILABLE,
])

/**
 * 앞뒤 공백을 지운 검색어. 없거나 공백뿐이거나 여러 개(q=a&q=b)면 null이고, 호출 측은 api를 부르지 않는다.
 * 100자를 넘으면 앞 100자만 쓴다(api는 101자 이상을 400으로 거절한다). 글자를 가르지 않게 코드 포인트로 자른다
 */
export function parseSearchQuery(q: string | string[] | undefined): string | null {
  if (typeof q !== 'string') return null
  const trimmed = q.trim()
  if (trimmed === '') return null
  return Array.from(trimmed).slice(0, SEARCH_QUERY_MAX_LENGTH).join('').trimEnd()
}

/** 머리줄 입력에 채울 검색어(URL의 q 값 전부). 본문과 같은 규칙이라 q가 정확히 하나일 때만 다듬고, 아니면 빈 값 */
export function toSearchInputQuery(values: string[]): string {
  return parseSearchQuery(values.length === 1 ? values[0] : values) ?? ''
}

export function toSearchMetadata(query: string | null): SearchMetadata {
  const title = query === null ? SEARCH_TITLE : `“${query}” ${SEARCH_TITLE}`
  return { title: `${title}${SITE_TITLE_SUFFIX}`, robots: { index: false } }
}

/** 구간 링크: 상세 화면을 구간 시작(초, ms의 소수 초는 버림)부터 연다 */
export function toSegmentHref(videoId: string, startMs: number): string {
  return toVideoTimeHref(videoId, toStartSecond(startMs))
}

export function formatSegmentTime(startMs: number): string {
  return formatTimestamp(toStartSecond(startMs))
}

/** api가 잠시 뒤 다시 하라고 거절한 결과(429·503). 오류가 아니라 안내로 보여 준다 */
export function isRetryLater(result: ApiResult<unknown>): boolean {
  return !result.ok && result.failure === 'http' && RETRY_LATER_STATUSES.has(result.status)
}

/** 썸네일 src(보안 싱크): https 주소만 쓰고 나머지는 null(썸네일 자리만 둔다) */
export function toThumbnailSrc(thumbnailUrl: string | null): string | null {
  const url = URL.parse(thumbnailUrl ?? '')
  return url?.protocol === HTTPS_PROTOCOL ? url.href : null
}

function toStartSecond(startMs: number): number {
  return Math.floor(startMs / MS_PER_SECOND)
}
