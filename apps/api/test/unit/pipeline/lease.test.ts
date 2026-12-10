// lease 판정 규칙(domain/lease.ts) 단위 테스트: 만료 경계(같은 시각 = 만료), 세대·상태, heartbeat 조건, MIN(now + TTL, 기한).
import { describe, expect, it } from 'vitest'
import {
  type ClaimState,
  decideClaim,
  decideHeartbeat,
  MAX_JOB_ATTEMPTS,
} from '../../../src/modules/pipeline/domain/lease.js'

const t0 = Date.parse('2026-12-09T00:00:00.000Z')
const durations = { ttlMs: 60_000, deadlineMs: 1_800_000 }
const hash = 'a'.repeat(64)

const queued: ClaimState = {
  state: 'QUEUED',
  generation: 1,
  attempt: 0,
  leaseEpoch: 0,
  leaseTokenHash: null,
  leaseOwner: null,
  leaseExpiresAt: null,
  deadlineAt: null,
}
const running: ClaimState = {
  state: 'RUNNING',
  generation: 1,
  attempt: 1,
  leaseEpoch: 1,
  leaseTokenHash: hash,
  leaseOwner: 'worker-a',
  leaseExpiresAt: at(60_000),
  deadlineAt: at(1_800_000),
}
const heartbeat = { generation: 1, leaseEpoch: 1, leaseTokenHash: hash, workerId: 'worker-a' }

describe('claim 판정(decideClaim)', () => {
  it('QUEUED면 granted: 만료 = now + TTL, 기한 = now + 종류별 기한', () => {
    expect(decideClaim(queued, 1, at(0), durations)).toEqual({
      outcome: 'granted',
      leaseExpiresAt: at(60_000),
      deadlineAt: at(1_800_000),
    })
  })

  it('잡이 없으면 not-found, 세대가 다르면(이전·이후 모두) superseded', () => {
    expect(decideClaim(null, 1, at(0), durations)).toEqual({ outcome: 'not-found' })
    expect(decideClaim({ ...queued, generation: 2 }, 1, at(0), durations).outcome).toBe(
      'superseded',
    )
    expect(decideClaim(queued, 2, at(0), durations).outcome).toBe('superseded')
  })

  it('QUEUED·RUNNING이 아닌 상태(종료)는 세대가 같아도 superseded', () => {
    expect(decideClaim({ ...running, state: 'COMPLETED' }, 1, at(0), durations)).toEqual({
      outcome: 'superseded',
      detail: '종료 상태(COMPLETED)',
    })
  })

  it('같은 세대의 FAILED는 failed(쓰기 없음), 다른 세대의 FAILED는 세대 불일치가 먼저라 superseded', () => {
    const failed = { ...queued, state: 'FAILED', attempt: MAX_JOB_ATTEMPTS }
    expect(decideClaim(failed, 1, at(0), durations)).toEqual({ outcome: 'failed' })
    expect(decideClaim(failed, 2, at(0), durations).outcome).toBe('superseded')
  })

  it('시도 상한 경계: lease가 만료된 잡은 claim을 상한-1번 받았으면 granted, 상한만큼 받았으면 exhausted', () => {
    const expired = { ...running, attempt: MAX_JOB_ATTEMPTS - 1 }
    expect(decideClaim(expired, 1, at(60_000), durations).outcome).toBe('granted')
    expect(
      decideClaim({ ...expired, attempt: MAX_JOB_ATTEMPTS }, 1, at(60_000), durations),
    ).toEqual({ outcome: 'exhausted', attempt: MAX_JOB_ATTEMPTS })
  })

  it('시도 상한에 닿았어도 lease가 유효한 동안은 lease-active(실행 중인 마지막 시도를 끊지 않는다)', () => {
    const lastAttempt = { ...running, attempt: MAX_JOB_ATTEMPTS }
    expect(decideClaim(lastAttempt, 1, at(59_999), durations).outcome).toBe('lease-active')
  })

  it('RUNNING이고 lease가 유효하면 lease-active, retryAt = lease 만료', () => {
    expect(decideClaim(running, 1, at(59_999), durations)).toEqual({
      outcome: 'lease-active',
      retryAt: at(60_000),
    })
  })

  it('retryAt은 lease 만료와 절대 기한 중 이른 쪽이다', () => {
    const nearDeadline = { ...running, leaseExpiresAt: at(90_000), deadlineAt: at(70_000) }
    expect(decideClaim(nearDeadline, 1, at(10_000), durations)).toEqual({
      outcome: 'lease-active',
      retryAt: at(70_000),
    })
  })

  it('만료 경계: now가 lease 만료와 같으면 이미 만료라 같은 세대로 재claim된다(granted)', () => {
    expect(decideClaim(running, 1, at(60_000), durations)).toMatchObject({ outcome: 'granted' })
  })

  it('lease가 남아 있어도 절대 기한이 지나면(같은 시각 포함) 재claim된다', () => {
    const pastDeadline = { ...running, leaseExpiresAt: at(120_000), deadlineAt: at(100_000) }
    expect(decideClaim(pastDeadline, 1, at(100_000), durations).outcome).toBe('granted')
    expect(decideClaim(pastDeadline, 1, at(99_999), durations).outcome).toBe('lease-active')
  })

  it('기한이 TTL보다 짧으면 claim 만료도 기한을 넘지 않는다', () => {
    expect(decideClaim(queued, 1, at(0), { ttlMs: 60_000, deadlineMs: 30_000 })).toEqual({
      outcome: 'granted',
      leaseExpiresAt: at(30_000),
      deadlineAt: at(30_000),
    })
  })
})

describe('heartbeat 판정(decideHeartbeat)', () => {
  it('모든 조건이 맞으면 만료를 MIN(now + TTL, 기한)으로 연장한다', () => {
    expect(decideHeartbeat(running, heartbeat, at(20_000), 60_000)).toEqual({
      outcome: 'extended',
      leaseExpiresAt: at(80_000),
      deadlineAt: at(1_800_000),
    })
    const late = { ...running, leaseExpiresAt: at(1_790_000) }
    expect(decideHeartbeat(late, heartbeat, at(1_770_000), 60_000)).toMatchObject({
      leaseExpiresAt: at(1_800_000),
    })
  })

  it('잡이 없으면 not-found', () => {
    expect(decideHeartbeat(null, heartbeat, at(0), 60_000)).toEqual({ outcome: 'not-found' })
  })

  it.each([
    ['state', { ...running, state: 'QUEUED' }, heartbeat],
    ['generation', running, { ...heartbeat, generation: 2 }],
    ['epoch', running, { ...heartbeat, leaseEpoch: 2 }],
    ['token', running, { ...heartbeat, leaseTokenHash: 'b'.repeat(64) }],
    ['owner', running, { ...heartbeat, workerId: 'worker-b' }],
  ])('조건 하나(%s)만 틀려도 lease-lost이고 틀린 조건만 기록한다', (reason, job, claim) => {
    expect(decideHeartbeat(job, claim, at(20_000), 60_000)).toEqual({
      outcome: 'lease-lost',
      failed: [reason],
    })
  })

  it('만료 경계: now가 lease 만료·절대 기한과 같으면 연장하지 않는다', () => {
    expect(decideHeartbeat(running, heartbeat, at(60_000), 60_000)).toEqual({
      outcome: 'lease-lost',
      failed: ['lease-expired'],
    })
    const deadlineNow = { ...running, leaseExpiresAt: at(90_000), deadlineAt: at(70_000) }
    expect(decideHeartbeat(deadlineNow, heartbeat, at(70_000), 60_000)).toEqual({
      outcome: 'lease-lost',
      failed: ['deadline'],
    })
  })
})

function at(ms: number): Date {
  return new Date(t0 + ms)
}
