// 공개 피드의 분류·쪽 넘김과 링크. 분류(c)와 커서는 URL(신뢰 경계)에서 받아 API 쿼리·링크에 인코딩해 싣는다.
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_NAMES,
  CATEGORY_TABS,
  MAIN_CATEGORY,
  type TabCategory,
} from './category'

export interface FeedQuery {
  category: TabCategory
  cursor?: string
}

/** 페이지 메타데이터. 비우면 공개 레이아웃의 기본값을 쓴다 */
export interface FeedMetadata {
  title?: string
  description?: string
}

interface FeedSearchParams {
  c?: string | string[]
  cursor?: string | string[]
}

const FEED_HOME_PATH = '/'
const SITE_TITLE_SUFFIX = ' — aitube'
const UNKNOWN_CATEGORY_TITLE = `없는 분류${SITE_TITLE_SUFFIX}`
const YOUTUBE_THUMBNAIL_BASE = 'https://i.ytimg.com/vi/'

/** 탭에 없는 분류는 null이다. 호출 측은 null이면 API를 부르지 않는다 */
export function parseFeedQuery({ c, cursor }: FeedSearchParams): FeedQuery | null {
  const category = c === undefined ? MAIN_CATEGORY : findTabCategory(c)
  if (category === null) return null
  return { category, cursor: typeof cursor === 'string' && cursor !== '' ? cursor : undefined }
}

/** 메인 분류를 생략해도 API 기본값이 DEV라 같은 목록이다 */
export function toPublicVideosQuery({ category, cursor }: FeedQuery): string {
  return toQueryString({ category: toCategoryParam(category), cursor })
}

export function toFeedHref(category: TabCategory, cursor?: string): string {
  return `${FEED_HOME_PATH}${toQueryString({ c: toCategoryParam(category), cursor })}`
}

export function toNextPageHref(category: TabCategory, nextCursor: string | null): string | null {
  if (nextCursor === null) return null
  return toFeedHref(category, nextCursor)
}

export function toFeedMetadata(query: FeedQuery | null): FeedMetadata {
  if (query === null) return { title: UNKNOWN_CATEGORY_TITLE }
  if (query.category === MAIN_CATEGORY) return {}
  return {
    title: `${CATEGORY_NAMES[query.category]}${SITE_TITLE_SUFFIX}`,
    description: CATEGORY_DESCRIPTIONS[query.category],
  }
}

export function toVideoHref(videoId: string): string {
  return `/videos/${encodeURIComponent(videoId)}`
}

export function toThumbnailUrl(videoId: string): string {
  return `${YOUTUBE_THUMBNAIL_BASE}${encodeURIComponent(videoId)}/hqdefault.jpg`
}

function findTabCategory(value: string | string[]): TabCategory | null {
  return CATEGORY_TABS.find((tab) => tab === value) ?? null
}

function toCategoryParam(category: TabCategory): string | undefined {
  return category === MAIN_CATEGORY ? undefined : category
}

function toQueryString(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, value)
  }
  const query = search.toString()
  return query === '' ? '' : `?${query}`
}
