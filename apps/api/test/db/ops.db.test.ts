// 운영 이벤트 원장(ops.events) DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 실제 OpsDailySummarySchedulerModule에 시계(OPS_CLOCK)만 가짜로 바꾼다(init하지 않아 실행기 타이머는 돌지 않는다).
// 구간 계산 분기는 test/unit/ops/daily-summary.test.ts.
import { Test, type TestingModule } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../src/common/database/database.module.js'
import { OPS_CLOCK } from '../../src/modules/ops/domain/daily-summary.js'
import { OpsDailySummarySchedulerModule } from '../../src/modules/ops/ops.module.js'
import { OpsDailySummarySchedulerService } from '../../src/modules/ops/ops.service.js'
import { OpsEventRepository } from '../../src/modules/ops/repository/ops-event.repository.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2 })

const FIRST_NOW = new Date('2026-12-30T10:00:00+09:00')
let nowValue = FIRST_NOW
const clock = { now: () => nowValue }
let moduleRef: TestingModule
let scheduler: OpsDailySummarySchedulerService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, OpsDailySummarySchedulerModule],
    })
      .overrideProvider(OPS_CLOCK)
      .useValue(clock)
      .compile()
  } finally {
    vi.unstubAllEnvs()
  }
  scheduler = moduleRef.get(OpsDailySummarySchedulerService)
})

beforeEach(async () => {
  nowValue = FIRST_NOW
  await pool.query('TRUNCATE ops.event_deliveries, ops.events')
})

afterAll(async () => {
  await moduleRef?.close()
  await pool.end()
})

describe('일일 요약 준비 알림(ops.events)', () => {
  it('빈 원장은 가장 최근 경계 하나만 넣고, 같은 구간을 다시 넣어도(실행기 재확인·저장소 직접) 한 행이다', async () => {
    expect(await scheduler.recordDueDailySummaries()).toBe(1)
    expect(await scheduler.recordDueDailySummaries()).toBe(0)
    const period = {
      start: new Date('2026-12-29T21:00:00+09:00'),
      end: new Date('2026-12-30T09:00:00+09:00'),
    }
    expect(
      await moduleRef.get(OpsEventRepository).insertDailySummaryEvents([period], nowValue),
    ).toBe(0)

    expect(await eventRows()).toEqual([
      {
        kind: 'daily_summary.ready',
        schema_version: 1,
        report_id: 'daily_summary:2026-12-30T09:00+09:00',
        period_start: period.start,
        period_end: period.end,
        created_at: FIRST_NOW,
        payload: {
          reportId: 'daily_summary:2026-12-30T09:00+09:00',
          periodStart: period.start.toISOString(),
          periodEnd: period.end.toISOString(),
        },
      },
    ])
  })

  it('jobs가 꺼져 있었으면 마지막 구간 끝 뒤의 지난 경계를 모두 따라잡는다', async () => {
    await scheduler.recordDueDailySummaries()
    nowValue = new Date('2026-12-31T22:00:00+09:00')

    expect(await scheduler.recordDueDailySummaries()).toBe(3)

    expect((await eventRows()).map((row) => row.report_id)).toEqual([
      'daily_summary:2026-12-30T09:00+09:00',
      'daily_summary:2026-12-30T21:00+09:00',
      'daily_summary:2026-12-31T09:00+09:00',
      'daily_summary:2026-12-31T21:00+09:00',
    ])
  })

  it('구간 끝이 시작보다 늦지 않으면 CHECK 위반으로 거절된다', async () => {
    await expect(
      pool.query(
        `INSERT INTO ops.events (kind, schema_version, report_id, period_start, period_end, created_at, payload)
         VALUES ('daily_summary.ready', 1, 'synthetic', $1, $1, $1, '{}')`,
        [FIRST_NOW],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'events_period_check' })
  })
})

/** 이벤트 행(구간 끝 순, id 제외) */
async function eventRows() {
  const { rows } = await pool.query(
    `SELECT kind, schema_version, report_id, period_start, period_end, created_at, payload
     FROM ops.events ORDER BY period_end`,
  )
  return rows
}
