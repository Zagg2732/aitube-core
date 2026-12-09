// complete 판정 규칙(domain/completion.ts) 단위 테스트. 시각·해시·워커 ID는 합성 값이다.
import { describe, expect, it } from 'vitest'
import {
  type CompleteClaim,
  decideComplete,
  type StoredReceipt,
} from '../../../src/modules/pipeline/domain/completion.js'
import type { LeaseState } from '../../../src/modules/pipeline/domain/lease.js'

const t0 = Date.parse('2026-12-09T00:00:00.000Z')
const at = (ms: number) => new Date(t0 + ms)
const hash = (char: string) => char.repeat(64)

const running = (): LeaseState & { kind: string } => ({
  kind: 'transcribe',
  state: 'RUNNING',
  generation: 1,
  leaseEpoch: 2,
  leaseTokenHash: hash('a'),
  leaseOwner: 'worker-a',
  leaseExpiresAt: at(60_000),
  deadlineAt: at(1_800_000),
})
const completed = (): LeaseState & { kind: string } => ({
  ...running(),
  state: 'COMPLETED',
  leaseTokenHash: null,
  leaseOwner: null,
  leaseExpiresAt: null,
  deadlineAt: null,
})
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
    expect(decideComplete(running(), null, claim, at(59_999))).toEqual({ outcome: 'accepted' })
  })

  it('잡이 없으면 not-found', () => {
    expect(decideComplete(null, null, claim, at(0))).toEqual({ outcome: 'not-found' })
  })

  it('같은 lease·같은 digest의 재전송은 replay(lease가 이미 정리된 COMPLETED여도, 만료 뒤여도)', () => {
    expect(decideComplete(completed(), receipt, claim, at(9_999_999))).toEqual({
      outcome: 'replay',
    })
  })

  it('같은 lease인데 digest가 다르면 digest-mismatch(기존 결과 유지)', () => {
    expect(decideComplete(completed(), receipt, { ...claim, digest: hash('e') }, at(1))).toEqual({
      outcome: 'digest-mismatch',
    })
  })

  it.each([
    ['epoch', { leaseEpoch: 1 }],
    ['토큰', { leaseTokenHash: hash('b') }],
    ['워커', { workerId: 'worker-b' }],
  ])('영수증과 %s이 다른 늦은 complete는 digest가 같아도 lease-lost', (_name, change) => {
    const decision = decideComplete(completed(), receipt, { ...claim, ...change }, at(1))
    expect(decision.outcome).toBe('lease-lost')
  })

  it.each([
    ['이전 epoch', { leaseEpoch: 1 }, 'epoch'],
    ['다른 토큰', { leaseTokenHash: hash('b') }, 'token'],
    ['다른 워커', { workerId: 'worker-b' }, 'owner'],
    ['다른 세대', { generation: 2 }, 'generation'],
  ])('RUNNING 잡에 %s로 온 complete는 lease-lost(%s 불일치)', (_name, change, failed) => {
    expect(decideComplete(running(), null, { ...claim, ...change }, at(1))).toEqual({
      outcome: 'lease-lost',
      failed: [failed],
    })
  })

  it('lease 만료 시각과 같으면(경계) lease-lost, 절대 기한이 지나도 lease-lost', () => {
    expect(decideComplete(running(), null, claim, at(60_000))).toEqual({
      outcome: 'lease-lost',
      failed: ['lease-expired'],
    })
    const job = { ...running(), leaseExpiresAt: at(1_800_000) }
    expect(decideComplete(job, null, claim, at(1_800_000))).toEqual({
      outcome: 'lease-lost',
      failed: ['lease-expired', 'deadline'],
    })
  })

  it('QUEUED 잡(claim 전)이나 영수증 없는 COMPLETED 잡의 complete는 lease-lost', () => {
    const queued = {
      ...completed(),
      state: 'QUEUED',
    }
    expect(decideComplete(queued, null, claim, at(1)).outcome).toBe('lease-lost')
    expect(decideComplete(completed(), null, claim, at(1)).outcome).toBe('lease-lost')
  })

  it('summarize 잡은 lease 보유자여도 unsupported-kind(15b), lease를 잃었으면 lease-lost가 먼저다', () => {
    const summarize = { ...running(), kind: 'summarize' }
    expect(decideComplete(summarize, null, claim, at(1))).toEqual({
      outcome: 'unsupported-kind',
      kind: 'summarize',
    })
    expect(decideComplete(summarize, null, { ...claim, leaseEpoch: 1 }, at(1)).outcome).toBe(
      'lease-lost',
    )
  })
})
