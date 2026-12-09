// 워커 lease 판정 규칙. 시각은 호출자가 넘기는 서버 시계 값(now) 하나로만 비교한다.
/** 판정 시각을 주는 시계 DI 토큰: `@Inject(LEASE_CLOCK) clock: Clock` */
export const LEASE_CLOCK = Symbol('LEASE_CLOCK')

export interface Clock {
  now(): Date
}

/** api 프로세스의 시스템 시계 */
export const systemClock: Clock = { now: () => new Date() }

/** 워커 ID: 소문자·숫자로 시작하고 소문자·숫자·하이픈, 최대 63자(DB CHECK와 같다) */
export const WORKER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/

/** 판정에 필요한 잠긴 잡 행의 lease 상태 */
export interface LeaseState {
  state: string
  generation: number
  leaseEpoch: number
  leaseTokenHash: string | null
  leaseOwner: string | null
  leaseExpiresAt: Date | null
  deadlineAt: Date | null
}

/** lease 수명과 이 잡 종류의 절대 기한(ms) */
export interface LeaseDurations {
  ttlMs: number
  deadlineMs: number
}

/** 시각이 now보다 뒤일 때만 유효(같으면 만료) */
const isAfter = (at: Date | null, now: Date) => at !== null && at.getTime() > now.getTime()

const earlier = (a: Date, b: Date) => (a.getTime() <= b.getTime() ? a : b)

/** 연장할 만료 시각: MIN(now + TTL, 절대 기한) */
export function nextLeaseExpiry(now: Date, ttlMs: number, deadlineAt: Date): Date {
  return earlier(new Date(now.getTime() + ttlMs), deadlineAt)
}

/** RUNNING 잡의 lease가 아직 유효한지: lease 만료와 절대 기한이 모두 now 뒤 */
export function isLeaseLive(job: LeaseState, now: Date): boolean {
  return isAfter(job.leaseExpiresAt, now) && isAfter(job.deadlineAt, now)
}

export type ClaimDecision =
  | { outcome: 'granted'; leaseExpiresAt: Date; deadlineAt: Date }
  | { outcome: 'not-found' }
  | { outcome: 'superseded'; detail: string }
  | { outcome: 'lease-active'; retryAt: Date }

/**
 * claim 판정.
 * - 세대가 다르거나 QUEUED·RUNNING이 아닌 잡 → superseded
 * - QUEUED, 또는 RUNNING이지만 lease 만료·절대 기한 경과 → granted(lease 새로 발급)
 * - RUNNING이고 lease가 유효 → lease-active, retryAt = MIN(lease 만료, 절대 기한)
 */
export function decideClaim(
  job: LeaseState | null,
  generation: number,
  now: Date,
  durations: LeaseDurations,
): ClaimDecision {
  if (job === null) return { outcome: 'not-found' }
  if (generation !== job.generation) {
    return {
      outcome: 'superseded',
      detail: `세대 불일치(요청 ${generation}, 현재 ${job.generation})`,
    }
  }
  if (job.state !== 'QUEUED' && job.state !== 'RUNNING') {
    return { outcome: 'superseded', detail: `종료 상태(${job.state})` }
  }
  if (job.state === 'RUNNING' && isLeaseLive(job, now)) {
    return {
      outcome: 'lease-active',
      retryAt: earlier(job.leaseExpiresAt as Date, job.deadlineAt as Date),
    }
  }
  const deadlineAt = new Date(now.getTime() + durations.deadlineMs)
  return {
    outcome: 'granted',
    leaseExpiresAt: nextLeaseExpiry(now, durations.ttlMs, deadlineAt),
    deadlineAt,
  }
}

/** heartbeat 요청(토큰은 해시로만 다룬다)과 인증된 워커 */
export interface HeartbeatClaim {
  generation: number
  leaseEpoch: number
  leaseTokenHash: string
  workerId: string
}

export type HeartbeatDecision =
  | { outcome: 'extended'; leaseExpiresAt: Date; deadlineAt: Date }
  | { outcome: 'not-found' }
  | { outcome: 'lease-lost'; failed: string[] }

/**
 * 요청이 현재 lease의 주인인지 확인하고 틀린 조건 이름을 돌려준다(빈 배열이면 유효한 lease 보유자).
 * 상태 RUNNING·세대·epoch·토큰 해시·소유자·lease 만료·절대 기한을 모두 본다(heartbeat·complete 공용).
 */
export function leaseMismatches(job: LeaseState, claim: HeartbeatClaim, now: Date): string[] {
  return [
    job.state !== 'RUNNING' && 'state',
    claim.generation !== job.generation && 'generation',
    claim.leaseEpoch !== job.leaseEpoch && 'epoch',
    claim.leaseTokenHash !== job.leaseTokenHash && 'token',
    claim.workerId !== job.leaseOwner && 'owner',
    !isAfter(job.leaseExpiresAt, now) && 'lease-expired',
    !isAfter(job.deadlineAt, now) && 'deadline',
  ].filter((reason): reason is string => reason !== false)
}

/**
 * heartbeat 판정. 상태·세대·epoch·토큰 해시·소유자·lease 만료·절대 기한을 모두 확인하고,
 * 하나라도 틀리면 lease-lost(틀린 조건 목록은 서버 로그용, 응답에 넣지 않는다).
 * 통과하면 만료를 MIN(now + TTL, 절대 기한)으로 연장한다.
 */
export function decideHeartbeat(
  job: LeaseState | null,
  claim: HeartbeatClaim,
  now: Date,
  ttlMs: number,
): HeartbeatDecision {
  if (job === null) return { outcome: 'not-found' }
  const failed = leaseMismatches(job, claim, now)
  if (failed.length > 0 || job.deadlineAt === null) return { outcome: 'lease-lost', failed }
  return {
    outcome: 'extended',
    leaseExpiresAt: nextLeaseExpiry(now, ttlMs, job.deadlineAt),
    deadlineAt: job.deadlineAt,
  }
}
