// 승인 채널 정기 수집의 시각 규칙(순수 함수): 예정 시각은 Asia/Seoul 벽시계 기준이고 서버 시간대와 무관하다.
// 실행기는 pipeline.service.ts의 PipelinePeriodicCollectionService.

/** Asia/Seoul 벽시계 연·월·일·시 */
interface WallClock {
  year: number
  month: number
  day: number
  hour: number
}

/** 기록된 회차 한 행(discovery periodic_collection_rounds)과 그 회차 완료 수집의 새 영상 수 합(기록 전이 섞이면 null) */
export interface PeriodicRoundRecord {
  slotAt: Date
  state: 'claimed' | 'finished' | 'missed'
  claimedAt: Date | null
  stopReason: 'completed' | 'quota_exceeded' | null
  newVideoCount: number | null
}

/**
 * 일일 요약의 회차 판정: finished(completed·quota_exceeded), missed 행, 행 없음(missing), claimed는 맡은 지
 * PERIODIC_ROUND_STALL_MS 안이면 in_progress·지나면 stalled
 */
export type PeriodicRoundVerdict =
  | 'completed'
  | 'quota_exceeded'
  | 'missed'
  | 'missing'
  | 'in_progress'
  | 'stalled'

/** 예정 시각 하나의 판정과 새 영상 수(행이 없거나 완료 수집이 없으면 0, 기록 전이 섞이면 null) */
export interface PeriodicRoundSummary {
  slotAt: Date
  result: PeriodicRoundVerdict
  newVideos: number | null
}

/** 예정 시각의 시간대 */
export const PERIODIC_COLLECTION_TIME_ZONE = 'Asia/Seoul'

// biome-ignore-start lint/style/noMagicNumbers: 이름 상수 구간
/** 하루 예정 시각(시, 정각). 00~09시는 쉰다 */
export const PERIODIC_COLLECTION_HOURS: readonly number[] = [0, 9, 12, 15, 18, 21]
/** 맡은 회차가 이만큼 지나도 끝나지 않으면 중단(stalled)으로 본다(프로세스가 회차 중에 죽음) */
export const PERIODIC_ROUND_STALL_MS = 6 * 60 * 60_000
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

/**
 * 구간 [start, end) 안이고 asOf 이하인 예정 시각마다 회차를 판정한다(이른 것부터). rounds는 그 구간의 기록된 회차 행이고,
 * 행이 없는 예정 시각(jobs가 꺼져 missed조차 남지 않음·첫 배포 전)은 missing이다
 */
export function summarizePeriodicRounds(
  rounds: readonly PeriodicRoundRecord[],
  start: Date,
  end: Date,
  asOf: Date,
): PeriodicRoundSummary[] {
  const bySlot = new Map(rounds.map((round) => [round.slotAt.getTime(), round]))
  return listPeriodicSlotsBetween(new Date(start.getTime() - 1), end)
    .filter((slot) => slot <= asOf)
    .map((slotAt) => {
      const round = bySlot.get(slotAt.getTime())
      if (round === undefined) return { slotAt, result: 'missing', newVideos: 0 }
      return { slotAt, result: judgeRound(round, asOf), newVideos: round.newVideoCount }
    })
}

function judgeRound(round: PeriodicRoundRecord, asOf: Date): PeriodicRoundVerdict {
  if (round.state === 'missed') return 'missed'
  if (round.state === 'finished')
    return round.stopReason === 'quota_exceeded' ? 'quota_exceeded' : 'completed'
  const claimedAt = round.claimedAt as Date
  return claimedAt.getTime() + PERIODIC_ROUND_STALL_MS <= asOf.getTime() ? 'stalled' : 'in_progress'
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
