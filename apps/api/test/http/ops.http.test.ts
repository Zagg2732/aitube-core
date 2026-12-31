// 운영 API(POST /ops/events/claim, GET /ops/summaries/:reportId) HTTP 경계 테스트. 실제 AppModule 배선에서 자동화 토큰 설정·
// 전달 저장소·원장 저장소·요약 집계 Service·ops 시계만 바꾼다(overrideProvider). claim·ack 저장 동작은 test/db/ops-delivery.db.test.ts,
// 요약 집계는 test/db/ops-summary.db.test.ts, 가드 분기는 test/unit/ops/ops-auth.guard.test.ts.
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { AUTOMATION_AUTH_CONFIG } from '../../src/common/config/api-config.module.js'
import { CatalogPublicVideoService } from '../../src/modules/catalog/catalog.service.js'
import { DiscoveryCollectionReportService } from '../../src/modules/discovery/discovery.service.js'
import { OPS_CLOCK } from '../../src/modules/ops/domain/daily-summary.js'
import { OpsEventRepository } from '../../src/modules/ops/repository/ops-event.repository.js'
import {
  type ClaimedEventRow,
  type ClaimInput,
  OpsEventDeliveryRepository,
} from '../../src/modules/ops/repository/ops-event-delivery.repository.js'
import { PipelineDailyReportService } from '../../src/modules/pipeline/pipeline.service.js'

const automationToken = 'T'.repeat(64)
const SHA256_HEX = /^[0-9a-f]{64}$/
const REPORT_ID = 'daily_summary:2026-12-31T09:00+09:00'
const PERIOD_START = new Date('2026-12-30T12:00:00.000Z')
const PERIOD_END = new Date('2026-12-31T00:00:00.000Z')
const AS_OF = new Date('2026-12-31T00:00:41.000Z')
const PROCESSING = {
  completed: { transcribe: 3, summarize: 2, classify: 2 },
  queued: 1,
  running: 0,
  failed: 1,
}

/** 마지막 claim 때 서비스가 저장소에 넘긴 임대 토큰 해시 */
let claimedHashes: readonly string[] = []

const repository = {
  claimEvents: vi.fn(async (input: ClaimInput): Promise<ClaimedEventRow[]> => {
    claimedHashes = input.leaseTokenHashes
    return []
  }),
  ackEvent: vi.fn(),
}

const events = {
  findDailySummaryEvent: vi.fn(async (reportId: string) =>
    reportId === REPORT_ID
      ? { reportId, schemaVersion: 1, periodStart: PERIOD_START, periodEnd: PERIOD_END }
      : null,
  ),
}
const pipeline = {
  summarizePeriodicRounds: vi.fn(async () => [
    { slotAt: PERIOD_START, result: 'completed', newVideos: 3 },
    { slotAt: new Date('2026-12-30T15:00:00.000Z'), result: 'missing', newVideos: 0 },
  ]),
  summarizeProcessing: vi.fn(async () => PROCESSING),
}

let app: INestApplication
let baseUrl: string

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AUTOMATION_AUTH_CONFIG)
    .useValue({ token: automationToken })
    .overrideProvider(OpsEventDeliveryRepository)
    .useValue(repository)
    .overrideProvider(OpsEventRepository)
    .useValue(events)
    .overrideProvider(PipelineDailyReportService)
    .useValue(pipeline)
    .overrideProvider(DiscoveryCollectionReportService)
    .useValue({ sumCollectedNewVideos: async () => null })
    .overrideProvider(CatalogPublicVideoService)
    .useValue({ countPublicVideos: async () => 512 })
    .overrideProvider(OPS_CLOCK)
    .useValue({ now: () => AS_OF })
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  repository.claimEvents.mockClear()
  events.findDailySummaryEvent.mockClear()
  pipeline.summarizePeriodicRounds.mockClear()
  pipeline.summarizeProcessing.mockClear()
})

afterAll(async () => {
  await app?.close()
})

describe('POST /ops/events/claim 본문 검증', () => {
  it('limit을 생략하면 기본 10건으로 claim하고, 명시적 null은 저장소를 부르지 않고 400이다', async () => {
    const omitted = await claim({})
    expect(omitted.status).toBe(200)
    expect(await omitted.json()).toEqual({ events: [] })
    expect(repository.claimEvents).toHaveBeenCalledTimes(1)
    expect(claimedHashes).toHaveLength(10)
    expect(claimedHashes.every((hash) => SHA256_HEX.test(hash))).toBe(true)

    const explicitNull = await claim({ limit: null })
    expect(explicitNull.status).toBe(400)
    expect(repository.claimEvents).toHaveBeenCalledTimes(1)
  })
})

describe('GET /ops/summaries/:reportId', () => {
  it('토큰이 없으면 401, 원장에 없는 reportId는 404이고 둘 다 no-store다', async () => {
    const unauthenticated = await fetch(summaryUrl(REPORT_ID))
    expect(unauthenticated.status).toBe(401)
    expect(unauthenticated.headers.get('cache-control')).toBe('no-store')
    expect(pipeline.summarizeProcessing).not.toHaveBeenCalled()

    const missing = await getSummary('daily_summary:2026-12-30T21:00+09:00')
    expect(missing.status).toBe(404)
    expect(missing.headers.get('cache-control')).toBe('no-store')
  })

  it('정상이면 200: 구간·asOf·잠정 여부와 회차·새 영상·처리·공개 수를 낸다', async () => {
    const response = await getSummary(REPORT_ID)

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      reportId: REPORT_ID,
      schemaVersion: 1,
      periodStart: '2026-12-30T12:00:00.000Z',
      periodEnd: '2026-12-31T00:00:00.000Z',
      asOf: '2026-12-31T00:00:41.000Z',
      provisional: true,
      provisionalUntil: '2026-12-31T06:00:00.000Z',
      rounds: [
        { slotAt: '2026-12-30T12:00:00.000Z', result: 'completed', newVideos: 3 },
        { slotAt: '2026-12-30T15:00:00.000Z', result: 'missing', newVideos: 0 },
      ],
      newVideos: null,
      processing: PROCESSING,
      publicVideos: 512,
    })
    expect(pipeline.summarizePeriodicRounds).toHaveBeenCalledWith(PERIOD_START, PERIOD_END, AS_OF)
  })
})

function summaryUrl(reportId: string) {
  return new URL(`/ops/summaries/${encodeURIComponent(reportId)}`, baseUrl)
}

function getSummary(reportId: string) {
  return fetch(summaryUrl(reportId), { headers: { authorization: `Bearer ${automationToken}` } })
}

function claim(body: unknown) {
  return fetch(new URL('/ops/events/claim', baseUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${automationToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
