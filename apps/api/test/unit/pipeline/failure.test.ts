// fail 판정 규칙(domain/failure.ts) 단위 테스트: 같은 lease의 재전송(replay)과 lease 보유자 확인. lease 조건 하나하나는
// listLeaseMismatches를 함께 쓰는 heartbeat 시험(lease.test.ts)이 망라한다.
import { describe, expect, it } from 'vitest'
import { decideFail, type FailureState } from '../../../src/modules/pipeline/domain/failure.js'

const t0 = Date.parse('2026-12-10T00:00:00.000Z')
const hash = 'a'.repeat(64)

const running: FailureState = {
  state: 'RUNNING',
  generation: 1,
  leaseEpoch: 2,
  leaseTokenHash: hash,
  leaseOwner: 'worker-a',
  leaseExpiresAt: at(60_000),
  deadlineAt: at(1_800_000),
  failureKind: null,
  failureStage: null,
}
/** running을 같은 lease의 fail이 끝낸 뒤의 행 */
const failed: FailureState = {
  ...running,
  state: 'FAILED',
  leaseTokenHash: null,
  leaseOwner: null,
  leaseExpiresAt: null,
  deadlineAt: null,
  failureKind: 'video-unavailable',
  failureStage: 'fetch-video-info',
}
const claim = {
  generation: 1,
  leaseEpoch: 2,
  leaseTokenHash: hash,
  workerId: 'worker-a',
  kind: 'video-unavailable',
  stage: 'fetch-video-info',
}

describe('fail 판정(decideFail)', () => {
  it('lease 보유자면 accepted, 잡이 없으면 not-found', () => {
    expect(decideFail(running, claim, at(1_000))).toEqual({ outcome: 'accepted' })
    expect(decideFail(null, claim, at(1_000))).toEqual({ outcome: 'not-found' })
  })

  it('같은 세대·epoch·kind·단계로 이미 FAILED면 replay(lease가 정리돼도, 만료 뒤여도)', () => {
    expect(decideFail(failed, claim, at(3_600_000))).toEqual({ outcome: 'replay' })
    const noStage = { ...failed, failureKind: 'unsupported-job', failureStage: null }
    expect(
      decideFail(noStage, { ...claim, kind: 'unsupported-job', stage: null }, at(1_000)),
    ).toEqual({ outcome: 'replay' })
  })

  it.each([
    ['다른 kind', { ...claim, kind: 'live-stream' }],
    ['다른 단계', { ...claim, stage: 'download-audio' }],
    ['다른 epoch(이전 lease)', { ...claim, leaseEpoch: 1 }],
  ])('FAILED 잡에 %s의 fail은 replay가 아니라 lease-lost다', (_name, request) => {
    expect(decideFail(failed, request, at(1_000))).toMatchObject({ outcome: 'lease-lost' })
  })

  it('시도 상한으로 FAILED가 된 잡(lease 정리됨)에 늦게 온 fail은 lease-lost다', () => {
    const exhausted = { ...failed, failureKind: 'attempts-exhausted', failureStage: null }
    expect(decideFail(exhausted, claim, at(1_000))).toEqual({
      outcome: 'lease-lost',
      failed: ['state', 'token', 'owner', 'lease-expired', 'deadline'],
    })
  })
})

function at(ms: number): Date {
  return new Date(t0 + ms)
}
