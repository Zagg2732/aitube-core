// 잡 실패 종료(fail) 판정 규칙. 시각은 호출자가 넘기는 서버 시계 값(now) 하나로만 비교한다(lease 판정과 같은 시계).
import { type HeartbeatClaim, type LeaseState, listLeaseMismatches } from './lease.js'

/** fail 요청(토큰은 해시로만 다룬다)과 인증된 워커, 영구 실패 kind·단계 */
export interface FailClaim extends HeartbeatClaim {
  kind: string
  stage: string | null
}

/** fail 판정에 필요한 잠긴 잡 행: lease 상태와 기록된 실패 kind·단계 */
export interface FailureState extends LeaseState {
  failureKind: string | null
  failureStage: string | null
}

export type FailDecision =
  | { outcome: 'accepted' }
  | { outcome: 'replay' }
  | { outcome: 'not-found' }
  | { outcome: 'lease-lost'; failed: string[] }

/**
 * fail 판정.
 * 1. 잡이 없으면 not-found.
 * 2. 같은 세대·epoch로 같은 kind·단계가 이미 FAILED로 기록됐으면 replay(커밋 뒤 응답 유실의 재전송, 기존 기록 재응답).
 *    FAILED는 lease 토큰을 지우므로 epoch로 대조한다. epoch는 claim마다 새로 오르는 값이고 응답에는 요청이 이미 아는 값과
 *    기록 시각만 있어, 같은 lease가 아니면 얻을 것이 없다.
 * 3. 그 밖에는 lease 보유자여야 한다(complete와 같은 조건). 하나라도 틀리면 lease-lost.
 * 4. 통과하면 accepted.
 */
export function decideFail(job: FailureState | null, claim: FailClaim, now: Date): FailDecision {
  if (job === null) return { outcome: 'not-found' }
  if (
    job.state === 'FAILED' &&
    job.generation === claim.generation &&
    job.leaseEpoch === claim.leaseEpoch &&
    job.failureKind === claim.kind &&
    job.failureStage === claim.stage
  ) {
    return { outcome: 'replay' }
  }
  const failed = listLeaseMismatches(job, claim, now)
  if (failed.length > 0) return { outcome: 'lease-lost', failed }
  return { outcome: 'accepted' }
}
