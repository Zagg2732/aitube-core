// 2차 승인 채널 영상 수집 규칙(순수 함수): 승인 예약 지연·수집 범위·영상 선별·YouTube 호출 재시도.
// 채널 수집 기능의 흐름은 pipeline.service.ts의 PipelineChannelCollectionService, YouTube 단계는 discovery.service.ts의 DiscoveryCollectionService.
import type {
  ChannelCollectionFailureCode,
  ChannelCollectionReason,
  ChannelCollectionState,
} from '@aitube/contracts'

/** 수집 대상 후보 영상 1편: 업로드 재생목록 항목에서 읽은 값 */
export interface UploadEntry {
  videoId: string
  publishedAt: Date
  title: string
  description: string
  thumbnailUrl: string | null
}

/** 수집 시점 통계(videos.list statistics). 숨긴 값·읽지 못한 값은 null, fetchedAt은 그 videos.list 응답 시각 */
export interface CollectedStats {
  viewCount: bigint | null
  likeCount: bigint | null
  commentCount: bigint | null
  fetchedAt: Date
}

/** 선별을 통과한 영상: 재생목록 값과 영상 길이·수집 시점 통계 */
export interface SelectedVideo extends UploadEntry {
  durationSeconds: number
  stats: CollectedStats
}

/** 영상 상세(videos.list)에서 선별에 쓰는 값(길이를 읽지 못하면 null)과 수집 시점 통계 */
export interface VideoFacts {
  durationSeconds: number | null
  liveBroadcastContent: string | null
  stats: CollectedStats
}

/** 한 페이지를 수집 기간으로 나눈 결과. 기간 밖 영상이 나오면 그 뒤 페이지는 모두 더 오래된 영상이다 */
export interface WindowSplit {
  inWindow: UploadEntry[]
  isBoundaryCrossed: boolean
}

/** 승인 예약 상태: 실행 대기, 실행함(수집 기능을 불렀음), 실행 전 판정이 바뀌었거나 실행 때 수집하지 않아 건너뜀 */
export type CollectionScheduleState = 'scheduled' | 'fired' | 'skipped'

/** 수집 실행 상태 */
export type CollectionRunState = 'running' | 'collected' | 'failed'

/** 정기 수집 회차 상태: 맡음(진행 중이거나 맡은 뒤 프로세스가 죽음), 끝남, 돌지 않고 지나감(jobs가 꺼져 있었음) */
export type PeriodicRoundState = 'claimed' | 'finished' | 'missed'

/** 끝난 회차의 종료 사유: 모든 채널을 봄, YouTube 할당량 초과로 남은 채널을 건너뜀 */
export type PeriodicRoundStopReason = 'completed' | 'quota_exceeded'

// biome-ignore-start lint/style/noMagicNumbers: 이름 상수 구간
/** 승인 뒤 예약 실행(채널 수집 호출)까지의 지연. 이 안에 판정이 바뀌면 예약을 건너뛴다 */
export const COLLECTION_DELAY_MS = 5 * 60_000

/** 수집 범위: 최근 몇 달의 업로드를, 최신순으로 최대 몇 편 */
export const COLLECTION_WINDOW_MONTHS = 3
export const COLLECTION_MAX_VIDEOS = 30

/** 이 길이(초) 이하는 쇼츠로 보고 뺀다(YouTube 쇼츠 최대 3분, 2024-10부터) */
export const SHORTS_MAX_SECONDS = 180

/** YouTube 호출 실패는 이 간격(늘려 감)으로 최대 3번 다시 부르고, 그다음 실패는 수집 실패로 끝낸다 */
export const COLLECTION_RETRY_DELAYS_MS: readonly number[] = [2_000, 4_000, 8_000]

/** 수집 중(running)인 실행이 이만큼 지나도 끝나지 않았으면 프로세스가 죽은 것으로 보고 interrupted 실패로 끝낸다 */
export const COLLECTION_STALE_RUNNING_MS = 10 * 60_000
// biome-ignore-end lint/style/noMagicNumbers: 이름 상수 구간 끝

/** 승인 예약 상태 목록(DB CHECK) */
export const COLLECTION_SCHEDULE_STATES = [
  'scheduled',
  'fired',
  'skipped',
] as const satisfies readonly CollectionScheduleState[]

/** 수집 실행 상태 목록(DB CHECK). 계약의 채널 수집 상태에 그대로 들어간다 */
export const COLLECTION_RUN_STATES = [
  'running',
  'collected',
  'failed',
] as const satisfies readonly (CollectionRunState & ChannelCollectionState)[]

/** 정기 수집 회차 상태 목록(DB CHECK) */
export const PERIODIC_ROUND_STATES = [
  'claimed',
  'finished',
  'missed',
] as const satisfies readonly PeriodicRoundState[]

/** 정기 수집 회차 종료 사유 목록(DB CHECK) */
export const PERIODIC_ROUND_STOP_REASONS = [
  'completed',
  'quota_exceeded',
] as const satisfies readonly PeriodicRoundStopReason[]

/** 수집을 부른 쪽 목록(DB CHECK) */
export const CHANNEL_COLLECTION_REASONS = [
  'approval_schedule',
  'manual',
  'scheduled',
] as const satisfies readonly ChannelCollectionReason[]

/** 실패 코드(원본 오류·키는 저장하지 않는다) */
export const CHANNEL_COLLECTION_FAILURE_CODES = [
  'api_key_missing',
  'quota_exceeded',
  'youtube_api_error',
  'raw_log_save_failed',
  'db_write_failed',
  'interrupted',
  'unexpected',
] as const satisfies readonly ChannelCollectionFailureCode[]

/** ISO 8601 길이(PT1H2M3S, P1DT2H 등). 날짜 부분은 일(D)만 온다 */
const ISO_DURATION_PATTERN = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600
const SECONDS_PER_DAY = 86_400
/** 제외할 방송 상태: 진행 중 생방송·예정(프리미어 포함) */
const EXCLUDED_BROADCASTS: readonly string[] = ['live', 'upcoming']

/** 수집 기간 시작: now에서 COLLECTION_WINDOW_MONTHS 달 전(UTC 달력 기준) */
export function computeWindowStart(now: Date): Date {
  const start = new Date(now)
  start.setUTCMonth(start.getUTCMonth() - COLLECTION_WINDOW_MONTHS)
  return start
}

/** 최신순 한 페이지를 기간 안(게시 시각 ≥ 기간 시작)과 경계 통과 여부로 나눈다 */
export function splitByWindow(entries: readonly UploadEntry[], windowStart: Date): WindowSplit {
  const inWindow = entries.filter((entry) => entry.publishedAt >= windowStart)
  return { inWindow, isBoundaryCrossed: inWindow.length < entries.length }
}

/**
 * 기간 안 영상 중 수집할 것만 길이를 붙여 고른다: 상세가 있고(삭제·비공개면 상세가 오지 않는다),
 * 쇼츠 길이 초과이며, 생방송·예정이 아닌 영상
 */
export function selectCollectable(
  entries: readonly UploadEntry[],
  factsByVideo: ReadonlyMap<string, VideoFacts>,
): SelectedVideo[] {
  return entries.flatMap((entry) => {
    const facts = factsByVideo.get(entry.videoId)
    if (facts === undefined || facts.durationSeconds === null) return []
    if (facts.durationSeconds <= SHORTS_MAX_SECONDS) return []
    if (EXCLUDED_BROADCASTS.includes(facts.liveBroadcastContent ?? '')) return []
    return [{ ...entry, durationSeconds: facts.durationSeconds, stats: facts.stats }]
  })
}

/** 최신순(게시 시각 내림차순, 같으면 영상 ID 순)으로 최대 COLLECTION_MAX_VIDEOS편 */
export function pickNewest(entries: readonly SelectedVideo[]): SelectedVideo[] {
  return [...entries]
    .sort(
      (a, b) =>
        b.publishedAt.getTime() - a.publishedAt.getTime() || a.videoId.localeCompare(b.videoId),
    )
    .slice(0, COLLECTION_MAX_VIDEOS)
}

/** ISO 8601 길이 → 초. 형식이 다르면 null */
export function parseIsoDuration(text: string): number | null {
  const match = ISO_DURATION_PATTERN.exec(text)
  if (match === null || text === 'P' || text.endsWith('T')) return null
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0))
  return days * SECONDS_PER_DAY + hours * SECONDS_PER_HOUR + minutes * SECONDS_PER_MINUTE + seconds
}

/**
 * YouTube 호출이 code로 실패했고 지금까지 retriesUsed번 다시 불렀을 때, 다시 부르기 전 기다릴 시간(ms). 다시 부르지 않으면 null.
 * 일시 오류(youtube_api_error)만 COLLECTION_RETRY_DELAYS_MS대로 다시 부른다. 쿼터 초과는 몇 초 안에 풀리지 않고,
 * 원본 로그 저장 실패는 YouTube 호출 실패가 아니라 바로 실패로 끝낸다.
 */
export function nextRetryDelayMs(
  code: ChannelCollectionFailureCode,
  retriesUsed: number,
): number | null {
  if (code !== 'youtube_api_error') return null
  return COLLECTION_RETRY_DELAYS_MS[retriesUsed] ?? null
}
