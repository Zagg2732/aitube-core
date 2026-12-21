import type {
  AdminSummaryResult,
  AdminTranscriptResult,
  AdminTranscriptSegment,
  TranscriptRepetition,
} from '@aitube/contracts'

/** 반복이 시작하는 전사 구간의 id. 배지의 "반복 구간으로 이동" 링크가 가리킨다 */
export const REPETITION_ANCHOR_ID = 'repetition-start'

const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3_600
const YOUTUBE_WATCH_URL = 'https://www.youtube.com/watch'
const NO_TRANSCRIPT_REASON = '전사가 아직 없어 요약도 없습니다.'
const REPETITION_SKIPPED_REASON = '이 전사 세대에서 반복이 감지되어 요약을 건너뛰었습니다.'
const SUMMARY_PENDING_REASON =
  '요약이 아직 저장되지 않았습니다. 대기·처리 중이거나 실패했을 수 있으니 목록에서 요약 상태를 확인하세요.'

/** 영상 시각(초)을 `m:ss`로, 1시간 이상이면 `h:mm:ss`로. 소수 초는 버린다 */
export function formatTimestamp(seconds: number): string {
  const total = Math.floor(seconds)
  const hours = Math.floor(total / SECONDS_PER_HOUR)
  const minutes = Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const secondsPart = padTwoDigits(total % SECONDS_PER_MINUTE)
  if (hours === 0) return `${minutes}:${secondsPart}`
  return `${hours}:${padTwoDigits(minutes)}:${secondsPart}`
}

/** YouTube 원본 링크. 시각(초)을 주면 그 시점(`&t=<초>s`)에서 시작한다 */
export function toYoutubeWatchHref(videoId: string, startSec?: number): string {
  const url = new URL(YOUTUBE_WATCH_URL)
  url.searchParams.set('v', videoId)
  if (startSec !== undefined) url.searchParams.set('t', `${Math.floor(startSec)}s`)
  return url.toString()
}

/** 반복 배지 문구(예: "반복 감지 · 요약 건너뜀 (1:05~2:40, 12회)") */
export function formatRepetitionBadge(repetition: TranscriptRepetition): string {
  const range = `${formatTimestamp(repetition.startSec)}~${formatTimestamp(repetition.endSec)}`
  return `반복 감지 · 요약 건너뜀 (${range}, ${repetition.repeats}회)`
}

/** 전사 구간이 반복 범위에 드는지: 반복이 시작한 구간부터, 반복이 끝나기 전에 시작한 구간까지 */
export function isRepetitionSegment(
  index: number,
  segment: AdminTranscriptSegment,
  repetition: TranscriptRepetition,
): boolean {
  return index >= repetition.firstSegmentIndex && segment.startSec < repetition.endSec
}

/** 표시 중인 요약이 표시 중인 전사보다 먼저 저장됐는지(이전 전사 세대를 기준으로 만든 요약) */
export function isSummaryFromOlderTranscript(
  summary: AdminSummaryResult,
  transcript: AdminTranscriptResult,
): boolean {
  return Date.parse(summary.createdAt) < Date.parse(transcript.createdAt)
}

/** 요약이 없을 때의 이유: 응답으로 알 수 있는 범위(전사 없음·반복으로 건너뜀·그 밖은 대기·처리 중 또는 실패) */
export function formatSummaryMissingReason(transcript: AdminTranscriptResult | null): string {
  if (transcript === null) return NO_TRANSCRIPT_REASON
  if (transcript.repetition !== null) return REPETITION_SKIPPED_REASON
  return SUMMARY_PENDING_REASON
}

function padTwoDigits(value: number): string {
  return String(value).padStart(2, '0')
}
