// 일일 요약 조회 응답(GET /ops/summaries/:reportId) 조립 규칙(순수 함수): 잠정 판정과 응답 모양. 숫자는 discovery·pipeline·catalog가 센다.

/** 정기 수집 회차 판정(pipeline이 정한다): 정상·할당량 중단·missed 행·행 없음·진행 중·중단 */
export type SummaryRoundResult =
  | 'completed'
  | 'quota_exceeded'
  | 'missed'
  | 'missing'
  | 'in_progress'
  | 'stalled'

/** 요약 한 번의 재료(구간은 원장 이벤트, asOf는 ops 시계) */
export interface DailySummaryInput {
  reportId: string
  schemaVersion: number
  periodStart: Date
  periodEnd: Date
  asOf: Date
  rounds: readonly { slotAt: Date; result: SummaryRoundResult; newVideos: number | null }[]
  newVideos: number | null
  processing: {
    completed: { transcribe: number; summarize: number; classify: number }
    queued: number
    running: number
    failed: number
  }
  publicVideos: number
}

/**
 * GET /ops/summaries/:reportId 응답. 구간 [periodStart, periodEnd). newVideos가 null이면 기록 전 수집이 섞였다(0과 다르다).
 * processing.queued·running과 publicVideos는 조회 시점 값(asOf는 조회 직전 ops 시계), failed는 구간 안에 실패해 지금도 FAILED인 잡 수다
 */
export interface DailySummaryResponse {
  reportId: string
  schemaVersion: number
  periodStart: string
  periodEnd: string
  asOf: string
  /** 회차 판정이 아직 바뀔 수 있다(asOf < provisionalUntil) */
  provisional: boolean
  provisionalUntil: string
  rounds: { slotAt: string; result: SummaryRoundResult; newVideos: number | null }[]
  newVideos: number | null
  processing: DailySummaryInput['processing']
  publicVideos: number
}

// biome-ignore-start lint/style/noMagicNumbers: 이름 상수 구간
/** 구간 끝 직전에 맡은 회차가 끝나거나 중단으로 판정되기까지(회차 중단 기한 6시간) 요약은 잠정이다 */
export const SUMMARY_PROVISIONAL_MS = 6 * 60 * 60_000
// biome-ignore-end lint/style/noMagicNumbers: 이름 상수 구간 끝

export function buildDailySummaryResponse(input: DailySummaryInput): DailySummaryResponse {
  const provisionalUntil = new Date(input.periodEnd.getTime() + SUMMARY_PROVISIONAL_MS)
  return {
    reportId: input.reportId,
    schemaVersion: input.schemaVersion,
    periodStart: input.periodStart.toISOString(),
    periodEnd: input.periodEnd.toISOString(),
    asOf: input.asOf.toISOString(),
    provisional: input.asOf < provisionalUntil,
    provisionalUntil: provisionalUntil.toISOString(),
    rounds: input.rounds.map(({ slotAt, result, newVideos }) => ({
      slotAt: slotAt.toISOString(),
      result,
      newVideos,
    })),
    newVideos: input.newVideos,
    processing: input.processing,
    publicVideos: input.publicVideos,
  }
}
