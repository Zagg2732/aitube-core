// 일일 요약 응답 조립(domain/summary-report.ts)의 잠정 경계: asOf < periodEnd + 6시간이면 잠정.
import { describe, expect, it } from 'vitest'
import {
  buildDailySummaryResponse,
  type DailySummaryInput,
} from '../../../src/modules/ops/domain/summary-report.js'

const PERIOD_END = new Date('2026-12-31T00:00:00.000Z')

describe('일일 요약 잠정 판정', () => {
  it('구간 끝 + 6시간 직전까지 잠정이고, 그 시각부터 확정이다', () => {
    expect(build(new Date('2026-12-31T05:59:59.999Z'))).toMatchObject({
      provisional: true,
      provisionalUntil: '2026-12-31T06:00:00.000Z',
    })
    expect(build(new Date('2026-12-31T06:00:00.000Z')).provisional).toBe(false)
  })
})

function build(asOf: Date) {
  const input: DailySummaryInput = {
    reportId: 'daily_summary:2026-12-31T09:00+09:00',
    schemaVersion: 1,
    periodStart: new Date('2026-12-30T12:00:00.000Z'),
    periodEnd: PERIOD_END,
    asOf,
    rounds: [],
    newVideos: 0,
    processing: {
      completed: { transcribe: 0, summarize: 0, classify: 0 },
      queued: 0,
      running: 0,
      failed: 0,
    },
    publicVideos: 0,
  }
  return buildDailySummaryResponse(input)
}
