// 승인 채널 정기 수집의 시각 규칙(순수 함수): 예정 시각은 Asia/Seoul 벽시계 기준이고 서버 시간대와 무관하다.
// 실행기는 pipeline.service.ts의 PipelinePeriodicCollectionService.

/** Asia/Seoul 벽시계 연·월·일·시 */
interface WallClock {
  year: number
  month: number
  day: number
  hour: number
}

/** 예정 시각의 시간대 */
export const PERIODIC_COLLECTION_TIME_ZONE = 'Asia/Seoul'

// biome-ignore-start lint/style/noMagicNumbers: 이름 상수 구간
/** 하루 예정 시각(시, 정각). 00~09시는 쉰다 */
export const PERIODIC_COLLECTION_HOURS: readonly number[] = [0, 9, 12, 15, 18, 21]
// biome-ignore-end lint/style/noMagicNumbers: 이름 상수 구간 끝

const wallClockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: PERIODIC_COLLECTION_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
  hourCycle: 'h23',
})

/** now 이하인 가장 최근 예정 시각(정각이면 그 시각) */
export function findLatestPeriodicSlot(now: Date): Date {
  const wall = toWallClock(now)
  const hour = PERIODIC_COLLECTION_HOURS.filter((slotHour) => slotHour <= wall.hour).at(-1)
  // 00시가 예정 시각이라 오늘 안에 항상 있다
  return fromWallClock({ ...wall, hour: hour as number })
}

/** now보다 늦은 가장 이른 예정 시각(오늘 남은 시각이 없으면 다음 날 첫 시각) */
export function findNextPeriodicSlot(now: Date): Date {
  const wall = toWallClock(now)
  const hour = PERIODIC_COLLECTION_HOURS.find((slotHour) => slotHour > wall.hour)
  if (hour !== undefined) return fromWallClock({ ...wall, hour })
  return fromWallClock({ ...wall, day: wall.day + 1, hour: PERIODIC_COLLECTION_HOURS[0] })
}

/** after보다 늦고 before보다 이른 예정 시각(둘 다 제외), 이른 것부터. jobs가 꺼져 돌지 않고 지나간 회차를 찾는다 */
export function listPeriodicSlotsBetween(after: Date, before: Date): Date[] {
  const slots: Date[] = []
  for (let slot = findNextPeriodicSlot(after); slot < before; slot = findNextPeriodicSlot(slot)) {
    slots.push(slot)
  }
  return slots
}

function toWallClock(at: Date): WallClock {
  const { year, month, day, hour } = readWallParts(at)
  return { year, month, day, hour }
}

/** Asia/Seoul 벽시계 정각 → 시각. 날짜가 넘치면(day + 1) Date.UTC가 다음 달·해로 넘긴다 */
function fromWallClock({ year, month, day, hour }: WallClock): Date {
  const asUtc = Date.UTC(year, month - 1, day, hour)
  return new Date(asUtc - offsetMs(new Date(asUtc)))
}

/** 그 시각의 Asia/Seoul UTC 차이(ms, 초 단위) */
function offsetMs(at: Date): number {
  const { year, month, day, hour, minute, second } = readWallParts(at)
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second)
  return wallAsUtc - (at.getTime() - at.getMilliseconds())
}

function readWallParts(at: Date): Record<string, number> {
  return Object.fromEntries(
    wallClockFormat.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
  )
}
