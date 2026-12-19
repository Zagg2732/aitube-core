// 공개 상세의 시각·링크·구간 계산. 시각(?t=)은 URL(신뢰 경계)에서 받아 0 이상 정수만 플레이어 시작 시각으로 쓴다.
import type {
  PublicSummaryDetail,
  PublicSummaryScene,
  PublicSummaryWatchPoint,
  PublicVideoDetail,
  PublicVideoListItem,
} from '@aitube/contracts'
import { HttpStatus } from '@/lib/http-status'
import type { ApiResult } from '@/lib/public-api-client'
import { toVideoHref } from './feed-page'
import { NO_TITLE } from './video-display'

/** 시간대별 상세 한 구간. lengthSec은 다음 구간 시작까지(마지막 구간은 영상 길이를 몰라 null) */
export interface DetailSection {
  startSec: number
  content: string
  lengthSec: number | null
}

export interface DetailMetadata {
  title?: string
  description?: string
}

const NON_NEGATIVE_INTEGER = /^\d+$/
const SAME_CATEGORY_LIMIT = 4
const SITE_TITLE_SUFFIX = ' — aitube'
const YOUTUBE_EMBED_BASE = 'https://www.youtube-nocookie.com/embed/'
const YOUTUBE_WATCH_BASE = 'https://www.youtube.com/watch'
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600

/** ?t= 값. 0 이상 정수 하나만 받고, 그 밖(음수·문자·소수·여러 값·안전 정수 초과)은 시작 시각 없음 */
export function parseStartSecond(t: string | string[] | undefined): number | undefined {
  if (typeof t !== 'string' || !NON_NEGATIVE_INTEGER.test(t)) return undefined
  const seconds = Number(t)
  return Number.isSafeInteger(seconds) ? seconds : undefined
}

/**
 * 공개할 수 없는 영상(404)과 형식이 틀린 id(400)는 확인된 부재다. 이 엔드포인트의 400은 videoId 형식 오류뿐이라
 * 둘 다 "찾지 못한 영상" 화면으로 보낸다
 */
export function isMissingVideo(result: ApiResult<unknown>): boolean {
  if (result.ok || result.failure !== 'http') return false
  return result.status === HttpStatus.NOT_FOUND || result.status === HttpStatus.BAD_REQUEST
}

/** 같은 분류 목록 첫 쪽(업로드 최신순)에서 지금 영상을 빼고 앞에서부터 최대 4편 */
export function pickSameCategoryVideos(
  items: PublicVideoListItem[],
  videoId: string,
): PublicVideoListItem[] {
  return items.filter((item) => item.videoId !== videoId).slice(0, SAME_CATEGORY_LIMIT)
}

/** 불러오지 못하면 공개 레이아웃의 기본 메타데이터를 쓴다 */
export function toDetailMetadata(result: ApiResult<PublicVideoDetail>): DetailMetadata {
  if (!result.ok) return {}
  return {
    title: `${result.body.title ?? NO_TITLE}${SITE_TITLE_SUFFIX}`,
    description: result.body.oneLine,
  }
}

/** 시작 시각 순으로 정렬하고 구간 길이를 붙인다 */
export function toDetailSections(details: PublicSummaryDetail[]): DetailSection[] {
  const sorted = [...details].sort((a, b) => a.startSec - b.startSec)
  return sorted.map((detail, index) => {
    const next = sorted[index + 1]
    return {
      startSec: detail.startSec,
      content: detail.content,
      lengthSec: next === undefined ? null : next.startSec - detail.startSec,
    }
  })
}

/** 핵심 장면 수: 모든 추천 대상의 장면에서 서로 다른 시작 시각의 수(같은 시각 장면은 하나로 친다) */
export function countKeyScenes(watchPoints: PublicSummaryWatchPoint[]): number {
  const startSeconds = watchPoints.flatMap((point) => point.scenes.map((scene) => scene.startSec))
  return new Set(startSeconds).size
}

export function sortScenes(scenes: PublicSummaryScene[]): PublicSummaryScene[] {
  return [...scenes].sort((a, b) => a.startSec - b.startSec)
}

/** 같은 상세 화면을 그 시각부터 여는 링크 */
export function toVideoTimeHref(videoId: string, startSec: number): string {
  return `${toVideoHref(videoId)}?t=${startSec}`
}

/** 자동재생 없는 youtube-nocookie 임베드 주소. 시작 시각이 있으면 start로 넘긴다 */
export function toPlayerSrc(videoId: string, startSec: number | undefined): string {
  const search = new URLSearchParams({ rel: '0', playsinline: '1' })
  if (startSec !== undefined) search.set('start', String(startSec))
  return `${YOUTUBE_EMBED_BASE}${encodeURIComponent(videoId)}?${search.toString()}`
}

export function toWatchUrl(videoId: string): string {
  return `${YOUTUBE_WATCH_BASE}?${new URLSearchParams({ v: videoId }).toString()}`
}

/** 초 → "4:07"·"1:02:03" */
export function formatTimestamp(totalSec: number): string {
  const hours = Math.floor(totalSec / SECONDS_PER_HOUR)
  const minutes = Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const seconds = padTwoDigits(totalSec % SECONDS_PER_MINUTE)
  if (hours === 0) return `${minutes}:${seconds}`
  return `${hours}:${padTwoDigits(minutes)}:${seconds}`
}

/** 구간 길이: "1분 25초"·"12분"·"40초"·"1시간 5분"(시간 단위가 있으면 초는 뺀다) */
export function formatSectionLength(totalSec: number): string {
  const hours = Math.floor(totalSec / SECONDS_PER_HOUR)
  const minutes = Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const seconds = totalSec % SECONDS_PER_MINUTE
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}시간`)
  if (minutes > 0) parts.push(`${minutes}분`)
  if (seconds > 0 && hours === 0) parts.push(`${seconds}초`)
  return parts.length === 0 ? '0초' : parts.join(' ')
}

function padTwoDigits(value: number): string {
  return String(value).padStart(2, '0')
}
