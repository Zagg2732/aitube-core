// 정기 수집 시각 규칙(domain/periodic-collection.ts) 단위 테스트: 쉬는 시간, 정각 경계, 00시 날짜(해) 넘김, 두 회차 사이 예정 시각.
// 서버 시간대와 무관한지 보려고 프로세스 시간대를 UTC·다른 시간대로 바꿔 같은 결과를 확인한다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  findLatestPeriodicSlot,
  findNextPeriodicSlot,
  listPeriodicSlotsBetween,
} from '../../../src/modules/pipeline/domain/periodic-collection.js'

const originalTimeZone = process.env.TZ

afterAll(() => {
  process.env.TZ = originalTimeZone
})

describe.each(['UTC', 'America/Los_Angeles'])('정기 수집 예정 시각(서버 시간대 %s)', (timeZone) => {
  beforeAll(() => {
    process.env.TZ = timeZone
  })

  it.each([
    // [현재(KST), 가장 최근 예정 시각(KST), 다음 예정 시각(KST)]
    [
      '쉬는 시간 02:00',
      '2026-12-23T02:00:00+09:00',
      '2026-12-23T00:00:00+09:00',
      '2026-12-23T09:00:00+09:00',
    ],
    [
      '정각 12:00',
      '2026-12-23T12:00:00+09:00',
      '2026-12-23T12:00:00+09:00',
      '2026-12-23T15:00:00+09:00',
    ],
    [
      '정각 직전 11:59:59.999',
      '2026-12-23T11:59:59.999+09:00',
      '2026-12-23T09:00:00+09:00',
      '2026-12-23T12:00:00+09:00',
    ],
    [
      '21시 뒤 해 넘김',
      '2026-12-31T22:30:00+09:00',
      '2026-12-31T21:00:00+09:00',
      '2027-01-01T00:00:00+09:00',
    ],
  ])('%s', (_label, now, latest, next) => {
    expect(findLatestPeriodicSlot(new Date(now))).toEqual(new Date(latest))
    expect(findNextPeriodicSlot(new Date(now))).toEqual(new Date(next))
  })
})

describe('두 시각 사이 예정 시각(listPeriodicSlotsBetween)', () => {
  it('양 끝을 빼고 이른 것부터 날짜를 넘겨 나열하며(쉬는 시간 제외), 이웃 회차 사이는 비어 있다', () => {
    expect(
      listPeriodicSlotsBetween(
        new Date('2026-12-23T18:00:00+09:00'),
        new Date('2026-12-24T12:00:00+09:00'),
      ),
    ).toEqual(
      ['2026-12-23T21:00:00+09:00', '2026-12-24T00:00:00+09:00', '2026-12-24T09:00:00+09:00'].map(
        (at) => new Date(at),
      ),
    )
    expect(
      listPeriodicSlotsBetween(
        new Date('2026-12-23T12:00:00+09:00'),
        new Date('2026-12-23T15:00:00+09:00'),
      ),
    ).toEqual([])
  })
})
