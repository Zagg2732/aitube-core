// 일일 요약 보고 구간 규칙(순수 함수): Asia/Seoul 09:00·21:00 경계마다 직전 12시간 구간 하나. 서버 시간대와 무관하다.
// 실행기는 ops.service.ts의 OpsDailySummarySchedulerService.

/** 판정 시각을 주는 시계 */
export interface Clock {
  now(): Date
}

/** 보고 구간 [start, end) */
export interface SummaryPeriod {
  start: Date
  end: Date
}

/** 일일 요약 준비 알림의 이벤트 종류와 payload 형식 판(바꾸면 올린다) */
export const DAILY_SUMMARY_READY_KIND = 'daily_summary.ready'
export const DAILY_SUMMARY_SCHEMA_VERSION = 1

/** ops 실행기의 시계 DI 토큰: `@Inject(OPS_CLOCK) clock: Clock` */
export const OPS_CLOCK = Symbol('OPS_CLOCK')

/** jobs 프로세스의 시스템 시계 */
export const systemClock: Clock = { now: () => new Date() }

// biome-ignore-start lint/style/noMagicNumbers: 이름 상수 구간
/** 보고 구간 길이. 경계 09·21시(Asia/Seoul)는 12시간 간격이다 */
const PERIOD_MS = 12 * 60 * 60_000
/**
 * Asia/Seoul UTC 차이(+09:00). 한국은 1988년 뒤로 일광 절약 시간이 없어 고정이다.
 * 그래서 경계 09·21시는 UTC 00·12시이고 UTC 시각을 12시간 단위로 내리면 된다
 */
const SEOUL_OFFSET_MS = 9 * 60 * 60_000
const SEOUL_OFFSET_SUFFIX = '+09:00'
/** ISO 8601 UTC 문자열에서 연-월-일T시:분 부분의 길이(YYYY-MM-DDTHH:MM) */
const ISO_MINUTE_LENGTH = 16
// biome-ignore-end lint/style/noMagicNumbers: 이름 상수 구간 끝

/**
 * now까지 지난 경계의 보고 구간, 이른 것부터. lastPeriodEnd(이미 낸 마지막 구간 끝)가 있으면 그 뒤 경계를 모두(빠진 보고 없음),
 * 없으면(첫 배포) 가장 최근에 지난 경계 하나만
 */
export function listDueSummaryPeriods(lastPeriodEnd: Date | null, now: Date): SummaryPeriod[] {
  const latestEnd = findLatestSummaryBoundary(now)
  const firstEnd =
    lastPeriodEnd === null ? latestEnd.getTime() : lastPeriodEnd.getTime() + PERIOD_MS
  const periods: SummaryPeriod[] = []
  for (let end = firstEnd; end <= latestEnd.getTime(); end += PERIOD_MS) {
    periods.push({ start: new Date(end - PERIOD_MS), end: new Date(end) })
  }
  return periods
}

/** now 이하인 가장 최근 경계(정각이면 그 시각) */
export function findLatestSummaryBoundary(now: Date): Date {
  return new Date(Math.floor(now.getTime() / PERIOD_MS) * PERIOD_MS)
}

/** now보다 늦은 가장 이른 경계 */
export function findNextSummaryBoundary(now: Date): Date {
  return new Date(findLatestSummaryBoundary(now).getTime() + PERIOD_MS)
}

/** 구간에서 정해지는 안정 보고 ID: `daily_summary:<구간 끝 Asia/Seoul 벽시계>+09:00` (예: daily_summary:2026-12-30T21:00+09:00) */
export function toDailySummaryReportId(period: SummaryPeriod): string {
  const wall = new Date(period.end.getTime() + SEOUL_OFFSET_MS).toISOString()
  return `daily_summary:${wall.slice(0, ISO_MINUTE_LENGTH)}${SEOUL_OFFSET_SUFFIX}`
}
