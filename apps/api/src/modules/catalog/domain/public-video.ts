// 공개 카탈로그 영상 피드·상세 규칙: 쪽 나누기·커서·공개 응답 조립. 응답 계약은 @aitube/contracts public-video.ts다.
// 공개 경계라 계약 필드를 하나씩 옮겨 만든다
// (읽기 결과를 펼쳐 싣지 않는다: 요약 모델·시도 횟수·생성 시각 등 운영 값이 새지 않게).
import type {
  PublicVideoCategory,
  PublicVideoDetail,
  PublicVideoListItem,
  PublicVideoListResponse,
  PublicVideoStats,
} from '@aitube/contracts'
import { encodePublicFeedCursor } from './video-cursor.js'

/** 수집한 영상의 표시 정보(pipeline 읽기 결과의 video) */
export interface CollectedVideoSource {
  title: string | null
  channelTitle: string | null
  publishedAt: Date | null
}

/** 피드 또는 관리자 추천에 표시할 대표 요약 */
export interface SummaryHeadlineSource {
  videoId: string
  category: PublicVideoCategory
  oneLine: string
  createdAt: Date
  video: CollectedVideoSource | null
  stats: VideoStatsSource | undefined
}

export interface PublicFeedRow extends SummaryHeadlineSource {
  uploadDate: string | null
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

/** 공개 목록 한 쪽의 영상 수 */
export const PUBLIC_VIDEO_PAGE_SIZE = 20

/**
 * 공개 목록 한 쪽. rows는 정렬 순서대로 한 쪽보다 최대 1건 더 읽은 행이고, 남는 행이 있으면 이 쪽 마지막 항목에서 다음 커서를 만든다
 */
export function toPublicVideoListPage(
  rows: readonly PublicFeedRow[],
  shouldIncludeFeatured: boolean,
  manual: SummaryHeadlineSource | null,
): PublicVideoListResponse {
  const page = rows.slice(0, PUBLIC_VIDEO_PAGE_SIZE)
  const last = page.at(-1)
  const hasNextPage = rows.length > PUBLIC_VIDEO_PAGE_SIZE && last !== undefined
  const items = page.map(toPublicVideoListItem)
  return {
    items,
    nextCursor: hasNextPage
      ? encodePublicFeedCursor({
          uploadDate: last.uploadDate,
          viewCount: last.stats?.viewCount ?? null,
          videoId: last.videoId,
        })
      : null,
    featured: selectFeaturedVideo(shouldIncludeFeatured, manual, items[0]),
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

function selectFeaturedVideo(
  shouldIncludeFeatured: boolean,
  manual: SummaryHeadlineSource | null,
  latest: PublicVideoListItem | undefined,
): PublicVideoListResponse['featured'] {
  if (!shouldIncludeFeatured) return null
  if (manual !== null) return { video: toPublicVideoListItem(manual), source: 'manual' }
  if (latest !== undefined) return { video: latest, source: 'latest' }
  return null
}

function toPublicVideoListItem(row: SummaryHeadlineSource): PublicVideoListItem {
  return {
    videoId: row.videoId,
    category: row.category,
    title: row.video?.title ?? null,
    channelTitle: row.video?.channelTitle ?? null,
    publishedAt: row.video?.publishedAt?.toISOString() ?? null,
    oneLine: row.oneLine,
    summarizedAt: row.createdAt.toISOString(),
    stats: toPublicVideoStats(row.stats),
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
