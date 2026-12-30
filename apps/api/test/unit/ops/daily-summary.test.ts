// 일일 요약 구간 규칙(ops/domain/daily-summary.ts) 단위 테스트: 09·21시(Asia/Seoul) 경계 직전·정각, 자정 넘김,
// 빈 원장(가장 최근 경계 하나), 여러 경계 따라잡기, 보고 ID 형식.
import { describe, expect, it } from 'vitest'
import {
  findLatestSummaryBoundary,
  findNextSummaryBoundary,
  listDueSummaryPeriods,
  toDailySummaryReportId,
} from '../../../src/modules/ops/domain/daily-summary.js'

describe('일일 요약 경계(09·21시 Asia/Seoul)', () => {
  it.each([
    // [현재(KST), 가장 최근 경계(KST), 다음 경계(KST)]
    [
      '09시 직전',
      '2026-12-30T08:59:59.999+09:00',
      '2026-12-29T21:00:00+09:00',
      '2026-12-30T09:00:00+09:00',
    ],
    [
      '09시 정각',
      '2026-12-30T09:00:00+09:00',
      '2026-12-30T09:00:00+09:00',
      '2026-12-30T21:00:00+09:00',
    ],
    [
      '21시 직후',
      '2026-12-30T21:00:00.001+09:00',
      '2026-12-30T21:00:00+09:00',
      '2026-12-31T09:00:00+09:00',
    ],
    [
      '자정 넘김(해 넘김)',
      '2027-01-01T00:30:00+09:00',
      '2026-12-31T21:00:00+09:00',
      '2027-01-01T09:00:00+09:00',
    ],
  ])('%s', (_label, now, latest, next) => {
    expect(findLatestSummaryBoundary(new Date(now))).toEqual(new Date(latest))
    expect(findNextSummaryBoundary(new Date(now))).toEqual(new Date(next))
  })
})

describe('낼 보고 구간(listDueSummaryPeriods)', () => {
  const NOW = new Date('2026-12-31T10:00:00+09:00')

  it('원장이 비어 있으면(첫 배포) 가장 최근에 지난 경계의 직전 12시간 구간 하나만', () => {
    expect(listDueSummaryPeriods(null, NOW)).toEqual([
      { start: new Date('2026-12-30T21:00:00+09:00'), end: new Date('2026-12-31T09:00:00+09:00') },
    ])
  })

  it('마지막 구간 끝 뒤에 지난 경계를 모두 이른 것부터 내고, 이미 다 냈으면 비어 있다', () => {
    expect(
      listDueSummaryPeriods(new Date('2026-12-30T09:00:00+09:00'), NOW).map(({ end }) => end),
    ).toEqual([new Date('2026-12-30T21:00:00+09:00'), new Date('2026-12-31T09:00:00+09:00')])
    expect(listDueSummaryPeriods(new Date('2026-12-31T09:00:00+09:00'), NOW)).toEqual([])
  })

  it('보고 ID는 구간 끝의 Asia/Seoul 벽시계로 정해진다', () => {
    expect(
      toDailySummaryReportId({
        start: new Date('2026-12-30T09:00:00+09:00'),
        end: new Date('2026-12-30T21:00:00+09:00'),
      }),
    ).toBe('daily_summary:2026-12-30T21:00+09:00')
  })
})
