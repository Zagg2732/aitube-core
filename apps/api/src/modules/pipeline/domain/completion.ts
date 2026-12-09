// 잡 완료(complete) 판정 규칙. 시각은 호출자가 넘기는 서버 시계 값(now) 하나로만 비교한다(lease 판정과 같은 시계).
import { type HeartbeatClaim, type LeaseState, leaseMismatches } from './lease.js'

/** complete 요청(토큰은 해시로만 다룬다)과 인증된 워커, 요청 digest(서버 재계산과 이미 일치한 값) */
export interface CompleteClaim extends HeartbeatClaim {
  digest: string
}

/** 같은 잡·같은 세대의 기존 완료 영수증과 그 리비전을 만든 워커 */
export interface StoredReceipt {
  leaseEpoch: number
  leaseTokenHash: string
  digest: string
  workerId: string
}

/** 이번 범위에서 complete를 받는 잡 종류(summarize는 15b) */
const COMPLETABLE_KIND = 'transcribe'

export type CompleteDecision =
  | { outcome: 'accepted' }
  | { outcome: 'replay' }
  | { outcome: 'not-found' }
  | { outcome: 'digest-mismatch' }
  | { outcome: 'lease-lost'; failed: string[] }
  | { outcome: 'unsupported-kind'; kind: string }

/**
 * complete 판정.
 * 1. 잡이 없으면 not-found.
 * 2. 같은 세대의 영수증이 있고 그 영수증의 epoch·토큰 해시·워커가 요청과 같으면(= 같은 lease의 재전송):
 *    digest도 같으면 replay(기존 영수증 재응답), 다르면 digest-mismatch(기존 결과 유지).
 * 3. 그 밖에는 lease 보유자여야 한다: RUNNING·세대·epoch·토큰·소유자·lease 만료·절대 기한 중 하나라도 틀리면 lease-lost.
 *    다른 lease로 이미 끝난 잡(COMPLETED)에 늦게 온 complete도 여기서 lease-lost다.
 * 4. complete를 받지 않는 종류(summarize)면 unsupported-kind.
 * 5. 통과하면 accepted(결과 계약 검사는 호출자가 이어서 한다).
 */
export function decideComplete(
  job: (LeaseState & { kind: string }) | null,
  receipt: StoredReceipt | null,
  claim: CompleteClaim,
  now: Date,
): CompleteDecision {
  if (job === null) return { outcome: 'not-found' }
  if (
    receipt !== null &&
    receipt.leaseEpoch === claim.leaseEpoch &&
    receipt.leaseTokenHash === claim.leaseTokenHash &&
    receipt.workerId === claim.workerId
  ) {
    return receipt.digest === claim.digest ? { outcome: 'replay' } : { outcome: 'digest-mismatch' }
  }
  const failed = leaseMismatches(job, claim, now)
  if (failed.length > 0) return { outcome: 'lease-lost', failed }
  if (job.kind !== COMPLETABLE_KIND) return { outcome: 'unsupported-kind', kind: job.kind }
  return { outcome: 'accepted' }
}
