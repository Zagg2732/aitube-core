// 공개(무인증) 영상 피드·상세 규칙: 쪽 나누기·커서·응답 조립. 응답 계약은 @aitube/contracts public-video.ts다.
// 공개 경계라 응답은 계약 필드를 하나씩 옮겨 만든다(저장소 행·관리자 응답을 펼쳐 싣지 않는다).
import type {
  PublicVideoDetail,
  PublicVideoListItem,
  PublicVideoListResponse,
} from '@aitube/contracts'

/** 다음 쪽의 시작 위치: 이전 쪽 마지막 항목의 정렬 키(summarizedAt, videoId) */
export interface PublicFeedCursor {
  summarizedAt: Date
  videoId: string
}

/** 저장소가 읽은 공개 목록 한 행(대표 요약의 한 줄 요약과 리비전 저장 시각) */
export interface PublicSummaryRow {
  videoId: string
  oneLine: string
  summarizedAt: Date
}

/** 요약 본문(공개 상세에서 영상 정보·시각을 뺀 필드) */
export type PublicSummaryBody = Omit<
  PublicVideoDetail,
  'videoId' | 'title' | 'channelTitle' | 'publishedAt' | 'summarizedAt'
>

/** 저장소가 읽은 공개 상세의 대표 요약 */
export interface PublicSummary {
  videoId: string
  summarizedAt: Date
  body: PublicSummaryBody
}

/** 수집한 영상(discovery)의 표시 정보 */
export interface PublicVideoSource {
  title: string
  channelTitle: string
  publishedAt: Date | null
}

/** 공개 목록 한 쪽의 영상 수 */
export const PUBLIC_VIDEO_PAGE_SIZE = 20

/**
 * 공개 목록 한 쪽. rows는 정렬 순서대로 한 쪽보다 최대 1건 더 읽은 행이고, 남는 행이 있으면 이 쪽 마지막 항목에서 다음 커서를 만든다
 */
export function toPublicVideoListPage(
  rows: readonly PublicSummaryRow[],
  sources: ReadonlyMap<string, PublicVideoSource>,
): PublicVideoListResponse {
  const page = rows.slice(0, PUBLIC_VIDEO_PAGE_SIZE)
  const last = page.at(-1)
  const hasNextPage = rows.length > PUBLIC_VIDEO_PAGE_SIZE && last !== undefined
  return {
    items: page.map((row) => toPublicVideoListItem(row, sources.get(row.videoId))),
    nextCursor: hasNextPage ? encodePublicFeedCursor(last) : null,
  }
}

/** 공개 상세. 수집하지 않은 영상이면 영상 정보가 null이다 */
export function toPublicVideoDetail(
  summary: PublicSummary,
  source: PublicVideoSource | undefined,
): PublicVideoDetail {
  const { body } = summary
  return {
    videoId: summary.videoId,
    title: source?.title ?? null,
    channelTitle: source?.channelTitle ?? null,
    publishedAt: source?.publishedAt?.toISOString() ?? null,
    summarizedAt: summary.summarizedAt.toISOString(),
    oneLine: body.oneLine,
    keyPoints: body.keyPoints,
    details: body.details,
    terms: body.terms,
    watchPoints: body.watchPoints,
    aiTech: body.aiTech,
    generalTech: body.generalTech,
  }
}

/** 커서 문자열: 정렬 키 [summarizedAt ISO, videoId]의 JSON을 base64url로 싼다(둘 다 응답에 이미 공개된 값이다) */
export function encodePublicFeedCursor(cursor: PublicFeedCursor): string {
  const json = JSON.stringify([cursor.summarizedAt.toISOString(), cursor.videoId])
  return Buffer.from(json, 'utf8').toString('base64url')
}

/**
 * 요청의 커서 문자열을 해석한다. encodePublicFeedCursor가 만든 형태가 아니거나 videoId가 영상 ID 형식이 아니면 null(400).
 * 영상 ID 형식은 계약(@aitube/job-contracts VIDEO_ID_PATTERN)을 호출자가 넘긴다(domain은 그 패키지를 import하지 않는다, B-4)
 */
export function parsePublicFeedCursor(
  text: string,
  videoIdPattern: RegExp,
): PublicFeedCursor | null {
  const bytes = Buffer.from(text, 'base64url')
  // Buffer는 base64url 밖의 문자를 조용히 버리므로 다시 싸서 원문과 같은지로 형식을 확인한다
  if (bytes.toString('base64url') !== text) return null
  const decoded = parseJson(bytes.toString('utf8'))
  if (!Array.isArray(decoded) || decoded.length !== 2) return null
  const [iso, videoId] = decoded as unknown[]
  if (typeof iso !== 'string' || typeof videoId !== 'string') return null
  if (!videoIdPattern.test(videoId)) return null
  const summarizedAt = new Date(iso)
  if (Number.isNaN(summarizedAt.getTime()) || summarizedAt.toISOString() !== iso) return null
  return { summarizedAt, videoId }
}

function toPublicVideoListItem(
  row: PublicSummaryRow,
  source: PublicVideoSource | undefined,
): PublicVideoListItem {
  return {
    videoId: row.videoId,
    title: source?.title ?? null,
    channelTitle: source?.channelTitle ?? null,
    publishedAt: source?.publishedAt?.toISOString() ?? null,
    oneLine: row.oneLine,
    summarizedAt: row.summarizedAt.toISOString(),
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
