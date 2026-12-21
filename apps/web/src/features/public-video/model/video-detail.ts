// 공개 상세의 시각·링크·구간 계산. 시각(?t=)은 URL(신뢰 경계)에서 받아 0 이상 정수만 플레이어 시작 시각으로 쓴다.
import type {
  PublicSummaryDetail,
  PublicSummaryScene,
  PublicSummaryWatchPoint,
  PublicVideoDetail,
  PublicVideoListItem,
} from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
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
  /** 같은 시각 장면이 여럿이면 " / "로 잇는다 */
  description: string
}

/**
 * 핵심 장면 이어보기의 다음 동작. stay: 그대로, next: 그 장면으로 이동, finish: 마지막 장면을 다 봄,
 * stop: 재생 위치가 장면 밖으로 벗어남(사용자가 다른 곳으로 옮김)
 */
export type QueueStep =
  | { kind: 'stay' }
  | { kind: 'next'; index: number }
  | { kind: 'finish' }
  | { kind: 'stop' }

/** 예상 시청 시간: 전체(영상 길이)와 핵심 장면 길이 합, 그 비율(%) */
export interface WatchEstimate {
  fullSec: number
  keySec: number
  keyPercent: number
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
const SCENE_DESCRIPTION_JOINER = ' / '
/** 장면 끝 이만큼 전에 다음 장면으로 넘긴다(플레이어 시각을 읽는 간격 때문에 끝을 넘기지 않게) */
const QUEUE_SCENE_END_LEAD_SEC = 0.3
/** 이어보기가 옮긴 직후 이 시간 동안은 플레이어 시각이 아직 옛 위치여도 판정하지 않는다 */
const QUEUE_OWN_SEEK_GRACE_MS = 1500
/** 재생 위치가 지금 장면 범위에서 이만큼 넘게 벗어나면 이어보기를 멈춘다 */
const QUEUE_DRIFT_SEC = 3
const PERCENT = 100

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

/** 모든 추천 대상 장면(겹침 포함, 추천 대상 순서) */
export function toSummaryScenes(watchPoints: PublicSummaryWatchPoint[]): PublicSummaryScene[] {
  return watchPoints.flatMap((point) => point.scenes)
}

/**
 * 핵심 장면(시각순): 같은 시각 장면은 설명을 이어 하나로 치고, 재생할 수 있는 끝 뒤 장면은 뺀다(길이를 알면 다시 계산).
 * 끝은 그 장면 뒤 첫 구간 시작과 다음 장면 시작 중 이른 쪽이며 최소 5초다. 플레이어가 읽은 영상 길이(durationSec)를
 * 알면 장면은 그 길이 안에서만 두고 끝도 길이로 자른다. 타임라인 끝은 마지막 칸을 그리려고 길이보다 늘어날 수 있어
 * 기준으로 쓰지 않는다(재생할 수 없는 꼬리를 빼야 마지막 장면을 다 봤다고 판정하고 예상 시간에도 넣지 않는다)
 */
export function toKeyScenes(
  scenes: PublicSummaryScene[],
  timeline: DetailTimeline,
  durationSec: number | null,
): KeyScene[] {
  const playableEndSec = durationSec ?? timeline.endSec
  const descriptions = new Map<number, string[]>()
  for (const scene of sortScenes(scenes)) {
    if (scene.startSec >= playableEndSec) continue
    descriptions.set(scene.startSec, [
      ...(descriptions.get(scene.startSec) ?? []),
      scene.description,
    ])
  }
  const grouped = [...descriptions]
  return grouped.map(([startSec, sceneDescriptions], index) => {
    const sectionEndSec =
      timeline.sections.find((section) => section.startSec > startSec)?.startSec ?? timeline.endSec
    const endSec = Math.min(sectionEndSec, grouped[index + 1]?.[0] ?? sectionEndSec)
    const minimumEndSec = Math.max(endSec, startSec + KEY_SCENE_MIN_SEC)
    return {
      startSec,
      endSec: durationSec === null ? minimumEndSec : Math.min(minimumEndSec, durationSec),
      description: sceneDescriptions.join(SCENE_DESCRIPTION_JOINER),
    }
  })
}

/**
 * 머리의 핵심 장면 수: 서로 다른 시작 시각의 수. 서버에서 그려 영상 길이를 모르므로 타임라인 끝 뒤 장면도 센다
 */
export function countKeyScenes(watchPoints: PublicSummaryWatchPoint[]): number {
  return new Set(toSummaryScenes(watchPoints).map((scene) => scene.startSec)).size
}

/**
 * 이어보기 판정(재생 위치를 읽을 때마다): 이어보기가 옮긴 직후 1.5초는 그대로 둔다. 장면 범위에서 3초 넘게
 * 벗어나면(사용자가 다른 곳으로 옮김) 멈추고, 장면 끝 0.3초 전에 이르면 다음 장면으로(마지막이면 끝) 넘긴다
 */
export function toQueueStep(
  keyScenes: KeyScene[],
  index: number,
  atSec: number,
  msSinceOwnSeek: number,
): QueueStep {
  if (msSinceOwnSeek < QUEUE_OWN_SEEK_GRACE_MS) return { kind: 'stay' }
  const scene = keyScenes[index]
  if (scene === undefined) return { kind: 'stop' }
  if (atSec < scene.startSec - QUEUE_DRIFT_SEC || atSec > scene.endSec + QUEUE_DRIFT_SEC) {
    return { kind: 'stop' }
  }
  if (atSec < scene.endSec - QUEUE_SCENE_END_LEAD_SEC) return { kind: 'stay' }
  return index + 1 < keyScenes.length ? { kind: 'next', index: index + 1 } : { kind: 'finish' }
}

/** 예상 시청 시간. 영상 길이를 모르면 null(확인 중) */
export function toWatchEstimate(
  keyScenes: KeyScene[],
  durationSec: number | null,
): WatchEstimate | null {
  if (durationSec === null) return null
  const keySec = keyScenes.reduce((sum, scene) => sum + (scene.endSec - scene.startSec), 0)
  return { fullSec: durationSec, keySec, keyPercent: (keySec / durationSec) * PERCENT }
}

/** "이 시점 링크": 이 사이트의 같은 상세를 그 시각(초, 소수 버림)부터 여는 절대 주소. 0초면 시각 없이 */
export function toVideoShareUrl(origin: string, videoId: string, atSec: number): string {
  const seconds = Math.floor(atSec)
  const path = seconds > 0 ? toVideoTimeHref(videoId, seconds) : toVideoHref(videoId)
  return `${origin}${path}`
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
