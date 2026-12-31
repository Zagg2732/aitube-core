// 운영 이벤트 전달(ops.event_deliveries) claim·ack DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 실제 OpsModule에 시계(OPS_CLOCK)만 가짜로 바꾼다. 이벤트는 SQL로 넣는다(합성 보고 ID). 가드는 test/unit/ops/ops-auth.guard.test.ts.
import { ConflictException, NotFoundException } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../src/common/database/database.module.js'
import { OPS_CLOCK } from '../../src/modules/ops/domain/daily-summary.js'
import { OpsModule } from '../../src/modules/ops/ops.module.js'
import { OpsEventDeliveryService } from '../../src/modules/ops/ops.service.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2 })

const START = new Date('2026-12-31T09:00:10+09:00')
const LEASE_MS = 5 * 60_000
const SYNTHETIC_REPORT_ID = /^synthetic:/
const LEASE_TOKEN = /^[A-Za-z0-9_-]{43}$/
let nowValue = START
const clock = { now: () => nowValue }
let moduleRef: TestingModule
let service: OpsEventDeliveryService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    moduleRef = await Test.createTestingModule({ imports: [DatabaseModule, OpsModule] })
      .overrideProvider(OPS_CLOCK)
      .useValue(clock)
      .compile()
  } finally {
    vi.unstubAllEnvs()
  }
  service = moduleRef.get(OpsEventDeliveryService)
})

beforeEach(async () => {
  nowValue = START
  await pool.query('TRUNCATE ops.event_deliveries, ops.events')
})

afterAll(async () => {
  await moduleRef?.close()
  await pool.end()
})

describe('운영 이벤트 claim·ack', () => {
  it('동시에 두 번 claim해도 각 이벤트는 한 번만 나가고, 응답에 원장 값·임대가 담긴다', async () => {
    const ids = await insertEvents(4)

    const [first, second] = await Promise.all([
      service.claimEvents('n8n', 3),
      service.claimEvents('n8n', 3),
    ])

    const claimedIds = [...first.events, ...second.events].map(({ id }) => id)
    expect(claimedIds.toSorted((a, b) => a - b)).toEqual(ids)
    expect(first.events[0]).toEqual({
      id: expect.any(Number),
      kind: 'daily_summary.ready',
      schemaVersion: 1,
      reportId: expect.stringMatching(SYNTHETIC_REPORT_ID),
      periodStart: expect.any(String),
      periodEnd: expect.any(String),
      payload: { reportId: expect.stringMatching(SYNTHETIC_REPORT_ID) },
      leaseToken: expect.stringMatching(LEASE_TOKEN),
      leaseExpiresAt: new Date(START.getTime() + LEASE_MS).toISOString(),
      attempt: 1,
    })
    expect((await service.claimEvents('n8n')).events).toEqual([])
  })

  it('임대가 만료되면 같은 이벤트를 attempt 2·새 토큰으로 다시 주고, 옛 토큰의 ack는 409다', async () => {
    const [id] = await insertEvents(1)
    const [firstLease] = (await service.claimEvents('n8n')).events
    nowValue = new Date(START.getTime() + LEASE_MS)

    const [secondLease] = (await service.claimEvents('n8n')).events

    expect(secondLease).toMatchObject({ id, attempt: 2 })
    expect(secondLease.leaseToken).not.toBe(firstLease.leaseToken)
    await expect(service.ackEvent('n8n', id, firstLease.leaseToken)).rejects.toBeInstanceOf(
      ConflictException,
    )
  })

  it('ack는 200, 같은 토큰 재요청은 같은 200, 전달 기록 없음은 404이고, ack한 이벤트는 claim에 나오지 않는다', async () => {
    const [id, unclaimedId] = await insertEvents(2)
    const [lease] = (await service.claimEvents('n8n', 1)).events
    nowValue = new Date(START.getTime() + LEASE_MS + 1)

    const acked = await service.ackEvent('n8n', id, lease.leaseToken)
    nowValue = new Date(nowValue.getTime() + 1000)

    expect(acked).toEqual({ id, ackedAt: new Date(START.getTime() + LEASE_MS + 1).toISOString() })
    expect(await service.ackEvent('n8n', id, lease.leaseToken)).toEqual(acked)
    await expect(service.ackEvent('n8n', unclaimedId, lease.leaseToken)).rejects.toBeInstanceOf(
      NotFoundException,
    )
    expect((await service.claimEvents('n8n')).events.map((event) => event.id)).toEqual([
      unclaimedId,
    ])
  })

  it('attempts가 1보다 작은 전달 행은 CHECK 위반으로 거절된다', async () => {
    const [id] = await insertEvents(1)

    await expect(
      pool.query(
        `INSERT INTO ops.event_deliveries (event_id, consumer, lease_token_hash, lease_expires_at, attempts, claimed_at)
         VALUES ($1, 'n8n', $2, $3, 0, $4)`,
        [id, 'a'.repeat(64), new Date(START.getTime() + LEASE_MS), START],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'event_deliveries_attempts_check' })
  })
})

/** 합성 daily_summary.ready 이벤트 count개(12시간 간격 구간). id 오름차순 */
async function insertEvents(count: number): Promise<number[]> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO ops.events (kind, schema_version, report_id, period_start, period_end, created_at, payload)
     SELECT 'daily_summary.ready', 1, 'synthetic:' || n,
            $1::timestamptz + (n - 1) * interval '12 hours', $1::timestamptz + n * interval '12 hours',
            $1::timestamptz, jsonb_build_object('reportId', 'synthetic:' || n)
     FROM generate_series(1, $2::int) AS n
     RETURNING id`,
    [new Date('2026-12-01T00:00:00Z'), count],
  )
  return rows.map(({ id }) => Number(id)).toSorted((a, b) => a - b)
}
