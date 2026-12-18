// 공개 메인(DEV) 피드의 쪽 넘김과 링크. 커서는 URL(신뢰 경계)에서 받아 API 쿼리·링크에 인코딩해 싣는다.

export interface FeedQuery {
  cursor?: string
}

interface FeedSearchParams {
  cursor?: string | string[]
}

export const FEED_HOME_PATH = '/'

/** 메인 피드(DEV) 이름과 설명 */
export const MAIN_FEED = {
  name: 'AI 개발',
  description: 'AI로 코드를 짜고, LLM 앱과 에이전트를 만드는 실무 영상',
} as const

const YOUTUBE_THUMBNAIL_BASE = 'https://i.ytimg.com/vi/'

/** 문자열 커서 하나만 받는다(빈 값·여러 값은 첫 쪽) */
export function parseFeedQuery({ cursor }: FeedSearchParams): FeedQuery {
  return { cursor: typeof cursor === 'string' && cursor !== '' ? cursor : undefined }
}

/** 공개 목록 API 쿼리. 분류를 생략하면 API가 DEV로 본다 */
export function toPublicVideosQuery({ cursor }: FeedQuery): string {
  if (cursor === undefined) return ''
  return `?${new URLSearchParams({ cursor })}`
}

/** 다음 쪽 링크. 마지막 쪽(nextCursor null)이면 null */
export function toNextPageHref(nextCursor: string | null): string | null {
  if (nextCursor === null) return null
  return `${FEED_HOME_PATH}?${new URLSearchParams({ cursor: nextCursor })}`
}

export function toVideoHref(videoId: string): string {
  return `/videos/${encodeURIComponent(videoId)}`
}

export function toThumbnailUrl(videoId: string): string {
  return `${YOUTUBE_THUMBNAIL_BASE}${encodeURIComponent(videoId)}/hqdefault.jpg`
}
