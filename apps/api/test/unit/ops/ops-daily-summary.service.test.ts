// OpsDailySummarySchedulerService(일일 요약 준비 알림 실행기) 단위 테스트. 실제 OpsDailySummarySchedulerModule 배선에서
// 원장 저장소·시계만 가짜로 바꾼다(DB 접속 없음). 도메인에 없는 흐름 결정만 본다: 확인 도중 경계를 넘기면 기다리지 않고 바로 다시 확인.
// 구간 계산은 daily-summary.test.ts, 원장 쓰기는 test/db/ops.db.test.ts.
import { Test, type TestingModule } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPS_CLOCK } from '../../../src/modules/ops/domain/daily-summary.js'
import { OpsDailySummarySchedulerModule } from '../../../src/modules/ops/ops.module.js'
import { OpsDailySummarySchedulerService } from '../../../src/modules/ops/ops.service.js'
import { OpsEventRepository } from '../../../src/modules/ops/repository/ops-event.repository.js'

const MINUTE_MS = 60_000
const events = { findLatestDailySummaryPeriodEnd: vi.fn(), insertDailySummaryEvents: vi.fn() }

let moduleRef: TestingModule | undefined
let nowMs = new Date('2026-12-30T20:59:00+09:00').getTime()

beforeEach(async () => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  moduleRef = await Test.createTestingModule({ imports: [OpsDailySummarySchedulerModule] })
    .overrideProvider(OpsEventRepository)
    .useValue(events)
    .overrideProvider(OPS_CLOCK)
    .useValue({ now: () => new Date(nowMs) })
    .compile()
})

afterEach(async () => {
  await moduleRef?.close()
  moduleRef = undefined
  vi.useRealTimers()
})

describe('일일 요약 확인 일정', () => {
  it('확인하는 동안 경계(21시)를 넘기면 다음 경계까지 기다리지 않고 바로 다시 확인한다', async () => {
    // 20:59에 밀린 09:00 구간을 쓰는 동안 21:01이 된다 → 다음 날 09시까지 자지 않고 21:00 구간을 바로 확인한다
    events.findLatestDailySummaryPeriodEnd
      .mockResolvedValueOnce(new Date('2026-12-29T21:00:00+09:00'))
      .mockResolvedValue(new Date('2026-12-30T09:00:00+09:00'))
    events.insertDailySummaryEvents
      .mockImplementationOnce(async () => {
        nowMs += 2 * MINUTE_MS
        return 1
      })
      .mockResolvedValue(1)

    moduleRef?.get(OpsDailySummarySchedulerService).onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(1)

    expect(events.insertDailySummaryEvents.mock.calls.map(([periods]) => periods)).toEqual([
      [
        {
          start: new Date('2026-12-29T21:00:00+09:00'),
          end: new Date('2026-12-30T09:00:00+09:00'),
        },
      ],
      [
        {
          start: new Date('2026-12-30T09:00:00+09:00'),
          end: new Date('2026-12-30T21:00:00+09:00'),
        },
      ],
    ])
  })
})
