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

/** 시간대별 상세 한 구간. 끝 = 다음 구간 시작(마지막 구간은 타임라인 끝) */
export interface DetailSection {
  startSec: number
  endSec: number
  content: string
}

/**
 * 칸 타임라인: 시작 시각순 구간과 끝 시각. 영상 길이는 플레이어가 준비돼야 알 수 있어서,
 * 그 전에는 마지막 구간 끝을 임시로 계산하고 isProvisional로 표시한다(길이를 알면 다시 계산)
 */
export interface DetailTimeline {
  sections: DetailSection[]
  endSec: number
  isProvisional: boolean
}

/** 핵심 장면 구간. 장면에는 끝이 없어 그 장면이 속한 구간의 끝(다음 장면이 먼저 오면 거기)까지로 본다 */
export interface KeyScene {
  startSec: number
  endSec: number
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
/** 길이를 모를 때 마지막 구간의 임시 길이: 앞 구간 길이의 중앙값(구간이 하나면 기본값), 최소값 이상 */
const PROVISIONAL_TAIL_MIN_SEC = 45
const PROVISIONAL_TAIL_DEFAULT_SEC = 60
/** 영상 길이가 마지막 구간 시작보다 짧게 읽힌 경우 마지막 칸에 주는 길이 */
const TAIL_AFTER_LAST_START_SEC = 15
/** 플레이어 시각이 구간 시작보다 조금 이르게 읽혀도 그 구간으로 친다 */
const SECTION_START_TOLERANCE_SEC = 0.25
/** 구간 시작 뒤 이 시간 안에서 "이전 구간"을 누르면 앞 구간으로, 그 뒤면 지금 구간 처음으로 간다 */
const PREVIOUS_RESTART_WINDOW_SEC = 3
const KEY_SCENE_MIN_SEC = 5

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

/** 시작 시각 순 구간과 타임라인 끝. durationSec(영상 길이)이 null이면 마지막 구간 끝은 임시 값이다 */
export function toDetailTimeline(
  details: PublicSummaryDetail[],
  durationSec: number | null,
): DetailTimeline {
  const sorted = [...details].sort((a, b) => a.startSec - b.startSec)
  const lastStartSec = sorted.at(-1)?.startSec ?? 0
  const isProvisional = durationSec === null
  const readEndSec = isProvisional ? lastStartSec + estimateTailLength(sorted) : durationSec
  const endSec = readEndSec > lastStartSec ? readEndSec : lastStartSec + TAIL_AFTER_LAST_START_SEC
  return {
    endSec,
    isProvisional,
    sections: sorted.map((detail, index) => ({
      startSec: detail.startSec,
      endSec: sorted[index + 1]?.startSec ?? endSec,
      content: detail.content,
    })),
  }
}

/** 그 시각의 구간 순번. 첫 구간 앞(도입)이면 null */
export function findSectionIndexAt(timeline: DetailTimeline, atSec: number): number | null {
  const index = timeline.sections.findLastIndex(
    (section) => section.startSec <= atSec + SECTION_START_TOLERANCE_SEC,
  )
  return index === -1 ? null : index
}

/**
 * "이전 구간" 대상 시각: 지금 구간 시작 뒤 3초가 지났으면 지금 구간 처음, 아니면 앞 구간 처음,
 * 첫 구간(또는 도입)이면 영상 처음. 이미 그 시각보다 앞이면(영상 처음) 없음
 */
export function findPreviousSectionStart(timeline: DetailTimeline, atSec: number): number | null {
  const index = findSectionIndexAt(timeline, atSec)
  const target = toPreviousTarget(timeline, index, atSec)
  return target < atSec ? target : null
}

/** "다음 구간" 대상 시각. 마지막 구간이면 없음 */
export function findNextSectionStart(timeline: DetailTimeline, atSec: number): number | null {
  const nextIndex = (findSectionIndexAt(timeline, atSec) ?? -1) + 1
  return timeline.sections[nextIndex]?.startSec ?? null
}

/** 모든 추천 대상 장면의 시작 시각(겹침 포함, 순서 없음) */
export function toSceneStartSeconds(watchPoints: PublicSummaryWatchPoint[]): number[] {
  return watchPoints.flatMap((point) => point.scenes.map((scene) => scene.startSec))
}

/**
 * 핵심 장면 띠: 같은 시각 장면은 하나로 치고, 타임라인 끝 뒤 장면은 뺀다(길이를 알면 다시 계산).
 * 끝은 그 장면 뒤 첫 구간 시작과 다음 장면 시작 중 이른 쪽이며 최소 5초다
 */
export function toKeyScenes(sceneStartSecs: number[], timeline: DetailTimeline): KeyScene[] {
  const starts = [...new Set(sceneStartSecs)]
    .filter((startSec) => startSec < timeline.endSec)
    .sort((a, b) => a - b)
  return starts.map((startSec, index) => {
    const sectionEndSec =
      timeline.sections.find((section) => section.startSec > startSec)?.startSec ?? timeline.endSec
    const endSec = Math.min(sectionEndSec, starts[index + 1] ?? sectionEndSec)
    return { startSec, endSec: Math.max(endSec, startSec + KEY_SCENE_MIN_SEC) }
  })
}

/**
 * 머리의 핵심 장면 수: 서로 다른 시작 시각의 수. 서버에서 그려 영상 길이를 모르므로 타임라인 끝 뒤 장면도 센다
 */
export function countKeyScenes(watchPoints: PublicSummaryWatchPoint[]): number {
  return new Set(toSceneStartSeconds(watchPoints)).size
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

/** 플레이어 iframe의 접근 이름 */
export function toPlayerTitle(title: string): string {
  return `${title} — YouTube 플레이어`
}

/** YouTube 원본 주소. atSec이 있으면 그 시각(초)부터 */
export function toWatchUrl(videoId: string, atSec?: number): string {
  const search = new URLSearchParams({ v: videoId })
  if (atSec !== undefined) search.set('t', `${Math.floor(atSec)}s`)
  return `${YOUTUBE_WATCH_BASE}?${search.toString()}`
}

/** 초 → "4:07"·"1:02:03"(소수 초는 버린다) */
export function formatTimestamp(timeSec: number): string {
  const totalSec = Math.floor(timeSec)
  const hours = Math.floor(totalSec / SECONDS_PER_HOUR)
  const minutes = Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const seconds = padTwoDigits(totalSec % SECONDS_PER_MINUTE)
  if (hours === 0) return `${minutes}:${seconds}`
  return `${hours}:${padTwoDigits(minutes)}:${seconds}`
}

/** 구간 길이: "1분 25초"·"12분"·"40초"·"1시간 5분"(시간 단위가 있으면 초는 뺀다, 소수 초는 반올림) */
export function formatSectionLength(lengthSec: number): string {
  const totalSec = Math.round(lengthSec)
  const hours = Math.floor(totalSec / SECONDS_PER_HOUR)
  const minutes = Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const seconds = totalSec % SECONDS_PER_MINUTE
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}시간`)
  if (minutes > 0) parts.push(`${minutes}분`)
  if (seconds > 0 && hours === 0) parts.push(`${seconds}초`)
  return parts.length === 0 ? '0초' : parts.join(' ')
}

function estimateTailLength(sorted: PublicSummaryDetail[]): number {
  const lengths = sorted
    .slice(1)
    .map((detail, index) => detail.startSec - sorted[index].startSec)
    .sort((a, b) => a - b)
  const median = lengths[Math.floor(lengths.length / 2)] ?? PROVISIONAL_TAIL_DEFAULT_SEC
  return Math.max(PROVISIONAL_TAIL_MIN_SEC, median)
}

function toPreviousTarget(timeline: DetailTimeline, index: number | null, atSec: number): number {
  if (index === null) return 0
  const current = timeline.sections[index]
  if (atSec - current.startSec > PREVIOUS_RESTART_WINDOW_SEC) return current.startSec
  return index === 0 ? 0 : timeline.sections[index - 1].startSec
}

function padTwoDigits(value: number): string {
  return String(value).padStart(2, '0')
}
