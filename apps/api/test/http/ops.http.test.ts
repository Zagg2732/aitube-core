// 운영 API(POST /ops/events/claim) HTTP 경계 테스트. 실제 AppModule 배선에서 자동화 토큰 설정과 전달 저장소만 바꾼다(overrideProvider).
// claim·ack 저장 동작은 test/db/ops-delivery.db.test.ts, 가드 분기는 test/unit/ops/ops-auth.guard.test.ts.
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { AUTOMATION_AUTH_CONFIG } from '../../src/common/config/api-config.module.js'
import {
  type ClaimedEventRow,
  type ClaimInput,
  OpsEventDeliveryRepository,
} from '../../src/modules/ops/repository/ops-event-delivery.repository.js'

const automationToken = 'T'.repeat(64)
const SHA256_HEX = /^[0-9a-f]{64}$/

/** 마지막 claim 때 서비스가 저장소에 넘긴 임대 토큰 해시 */
let claimedHashes: readonly string[] = []

const repository = {
  claimEvents: vi.fn(async (input: ClaimInput): Promise<ClaimedEventRow[]> => {
    claimedHashes = input.leaseTokenHashes
    return []
  }),
  ackEvent: vi.fn(),
}

let app: INestApplication
let baseUrl: string

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AUTOMATION_AUTH_CONFIG)
    .useValue({ token: automationToken })
    .overrideProvider(OpsEventDeliveryRepository)
    .useValue(repository)
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  repository.claimEvents.mockClear()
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

function claim(body: unknown) {
  return fetch(new URL('/ops/events/claim', baseUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${automationToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}
