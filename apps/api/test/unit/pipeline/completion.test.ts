// complete 판정 규칙(domain/completion.ts) 단위 테스트. 시각·해시·워커 ID는 합성 값이다.
// lease 조건 하나하나(상태·세대·epoch·토큰·소유자·만료·기한)는 lease.test.ts의 heartbeat 판정이 망라한다(같은 listLeaseMismatches).
import { describe, expect, it } from 'vitest'
import {
  type CompleteClaim,
  decideComplete,
  type StoredReceipt,
} from '../../../src/modules/pipeline/domain/completion.js'
import type { LeaseState } from '../../../src/modules/pipeline/domain/lease.js'

const t0 = Date.parse('2026-12-09T00:00:00.000Z')

const running: LeaseState = {
  state: 'RUNNING',
  generation: 1,
  leaseEpoch: 2,
  leaseTokenHash: hash('a'),
  leaseOwner: 'worker-a',
  leaseExpiresAt: at(60_000),
  deadlineAt: at(1_800_000),
}
const completed: LeaseState = {
  ...running,
  state: 'COMPLETED',
  leaseTokenHash: null,
  leaseOwner: null,
  leaseExpiresAt: null,
  deadlineAt: null,
}
const claim: CompleteClaim = {
  generation: 1,
  leaseEpoch: 2,
  leaseTokenHash: hash('a'),
  workerId: 'worker-a',
  digest: hash('d'),
}
const receipt: StoredReceipt = {
  leaseEpoch: 2,
  leaseTokenHash: hash('a'),
  digest: hash('d'),
  workerId: 'worker-a',
}

describe('complete 판정(decideComplete)', () => {
  it('lease 보유자의 complete는 만료 1ms 전까지 승인한다', () => {
    expect(decideComplete(running, null, claim, at(59_999))).toEqual({ outcome: 'accepted' })
  })

  it('잡이 없으면 not-found', () => {
    expect(decideComplete(null, null, claim, at(0))).toEqual({ outcome: 'not-found' })
  })

  it('같은 lease·같은 digest의 재전송은 replay(lease가 이미 정리된 COMPLETED여도, 만료 뒤여도)', () => {
    expect(decideComplete(completed, receipt, claim, at(9_999_999))).toEqual({
      outcome: 'replay',
    })
  })

  it('같은 lease인데 digest가 다르면 digest-mismatch(기존 결과 유지)', () => {
    expect(decideComplete(completed, receipt, { ...claim, digest: hash('e') }, at(1))).toEqual({
      outcome: 'digest-mismatch',
    })
  })

  it.each([
    ['epoch', { leaseEpoch: 1 }],
    ['토큰', { leaseTokenHash: hash('b') }],
    ['워커', { workerId: 'worker-b' }],
  ])('영수증과 %s이 다른 늦은 complete는 digest가 같아도 lease-lost', (_name, change) => {
    const decision = decideComplete(completed, receipt, { ...claim, ...change }, at(1))
    expect(decision.outcome).toBe('lease-lost')
  })

  it('영수증이 없으면 lease 판정을 따른다: RUNNING 잡에 이전 epoch로 온 complete는 lease-lost', () => {
    expect(decideComplete(running, null, { ...claim, leaseEpoch: 1 }, at(1))).toEqual({
      outcome: 'lease-lost',
      failed: ['epoch'],
    })
  })
})

function at(ms: number): Date {
  return new Date(t0 + ms)
}

function hash(char: string): string {
  return char.repeat(64)
}
