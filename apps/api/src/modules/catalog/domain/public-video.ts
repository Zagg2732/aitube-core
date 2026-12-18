// 공개 카탈로그 영상 피드·상세 규칙: 쪽 나누기·커서·공개 응답 조립. 응답 계약은 @aitube/contracts public-video.ts다.
// 입력은 pipeline 대표 요약 읽기 결과(PipelineSummaryService)이고, 공개 경계라 계약 필드를 하나씩 옮겨 만든다
// (읽기 결과를 펼쳐 싣지 않는다: 요약 모델·시도 횟수·생성 시각 등 운영 값이 새지 않게).
import type {
  PublicVideoCategory,
  PublicVideoDetail,
  PublicVideoListItem,
  PublicVideoListResponse,
  PublicVideoStats,
} from '@aitube/contracts'

/** 다음 쪽의 시작 위치: 이전 쪽 마지막 항목의 정렬 키(summarizedAt, videoId) */
export interface PublicFeedCursor {
  summarizedAt: Date
  videoId: string
}

/** 수집한 영상의 표시 정보(pipeline 읽기 결과의 video) */
export interface CollectedVideoSource {
  title: string
  channelTitle: string
  publishedAt: Date | null
}

/** 대표 요약 목록 한 행(pipeline 읽기 결과). createdAt = 요약 리비전 저장 시각 */
export interface SummaryHeadlineSource {
  videoId: string
  category: PublicVideoCategory
  oneLine: string
  createdAt: Date
  video: CollectedVideoSource | null
}

/** 요약 본문 중 공개하는 필드의 저장 형태(장면 시각은 start 정수 초) */
export interface SummaryContentSource {
  oneLine: string
  keyPoints: string[]
  details: { start: number; content: string }[]
  terms: { term: string; description: string }[]
  watchPoints: {
    audience: string
    reason: string
    scenes: { start: number; description: string }[]
  }[]
  aiTech: string[]
  generalTech: string[]
}

/** 영상의 대표 요약(pipeline 읽기 결과) */
export interface VideoSummarySource {
  videoId: string
  category: PublicVideoCategory
  createdAt: Date
  summary: SummaryContentSource
  video: CollectedVideoSource | null
}

export interface VideoStatsSource {
  viewCount: bigint
  likeCount: bigint | null
  fetchedAt: Date
}

type VideoStatsById = ReadonlyMap<string, VideoStatsSource>

/** 공개 목록 한 쪽의 영상 수 */
export const PUBLIC_VIDEO_PAGE_SIZE = 20

/**
 * 공개 목록 한 쪽. rows는 정렬 순서대로 한 쪽보다 최대 1건 더 읽은 행이고, 남는 행이 있으면 이 쪽 마지막 항목에서 다음 커서를 만든다
 */
export function toPublicVideoListPage(
  rows: readonly SummaryHeadlineSource[],
  shouldIncludeFeatured: boolean,
  manual: SummaryHeadlineSource | null,
  stats: VideoStatsById,
): PublicVideoListResponse {
  const page = rows.slice(0, PUBLIC_VIDEO_PAGE_SIZE)
  const last = page.at(-1)
  const hasNextPage = rows.length > PUBLIC_VIDEO_PAGE_SIZE && last !== undefined
  const items = page.map((row) => toPublicVideoListItem(row, stats.get(row.videoId)))
  return {
    items,
    nextCursor: hasNextPage
      ? encodePublicFeedCursor({ summarizedAt: last.createdAt, videoId: last.videoId })
      : null,
    featured: selectFeaturedVideo(shouldIncludeFeatured, manual, items[0], stats),
  }
}

/** 공개 상세. 수집하지 않은 영상이면 영상 정보가 null이다 */
export function toPublicVideoDetail(
  source: VideoSummarySource,
  stats: VideoStatsSource | undefined,
): PublicVideoDetail {
  const { summary, video } = source
  return {
    videoId: source.videoId,
    category: source.category,
    title: video?.title ?? null,
    channelTitle: video?.channelTitle ?? null,
    publishedAt: video?.publishedAt?.toISOString() ?? null,
    summarizedAt: source.createdAt.toISOString(),
    stats: toPublicVideoStats(stats),
    oneLine: summary.oneLine,
    keyPoints: summary.keyPoints,
    details: summary.details.map((detail) => ({ startSec: detail.start, content: detail.content })),
    terms: summary.terms.map((term) => ({ term: term.term, description: term.description })),
    watchPoints: summary.watchPoints.map((point) => ({
      audience: point.audience,
      reason: point.reason,
      scenes: point.scenes.map((scene) => ({
        startSec: scene.start,
        description: scene.description,
      })),
    })),
    aiTech: summary.aiTech,
    generalTech: summary.generalTech,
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

function selectFeaturedVideo(
  shouldIncludeFeatured: boolean,
  manual: SummaryHeadlineSource | null,
  latest: PublicVideoListItem | undefined,
  stats: VideoStatsById,
): PublicVideoListResponse['featured'] {
  if (!shouldIncludeFeatured) return null
  if (manual !== null)
    return { video: toPublicVideoListItem(manual, stats.get(manual.videoId)), source: 'manual' }
  if (latest !== undefined) return { video: latest, source: 'latest' }
  return null
}

function toPublicVideoListItem(
  row: SummaryHeadlineSource,
  stats: VideoStatsSource | undefined,
): PublicVideoListItem {
  return {
    videoId: row.videoId,
    category: row.category,
    title: row.video?.title ?? null,
    channelTitle: row.video?.channelTitle ?? null,
    publishedAt: row.video?.publishedAt?.toISOString() ?? null,
    oneLine: row.oneLine,
    summarizedAt: row.createdAt.toISOString(),
    stats: toPublicVideoStats(stats),
  }
}

function toPublicVideoStats(stats: VideoStatsSource | undefined): PublicVideoStats | null {
  if (stats === undefined) return null
  return {
    viewCount: Number(stats.viewCount),
    likeCount: stats.likeCount === null ? null : Number(stats.likeCount),
    fetchedAt: stats.fetchedAt.toISOString(),
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
