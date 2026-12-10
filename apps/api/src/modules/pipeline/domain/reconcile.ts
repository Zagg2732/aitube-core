// reconciler 고아 판정 규칙. DB 후보 조건(비종료·lease 무효·미발행 outbox 없음·기준 시간 경과)은 저장소 쿼리가 맡고,
// 여기서는 후보 세대의 BullMQ 상태로 고아 여부와 복구 방법만 정한다.

/** 큐 잡 상태(BullMQ 상태 이름). 기록이 없으면 null */
export type QueueJobState = string | null

export type OrphanDecision =
  /** 큐에 살아 있다(대기·지연·실행 중 등): 건드리지 않는다 */
  | { outcome: 'live' }
  /** 고아: 새 세대(현재 + 1)로 다시 대기시킨다 */
  | { outcome: 'requeue' }
  /** 고아지만 세대 상한: 잡을 FAILED(orphan-exhausted)로 끝낸다 */
  | { outcome: 'exhausted' }

/** reconciler가 올리는 세대의 상한. 이 세대의 고아는 더 올리지 않고 FAILED로 끝낸다(운영자 재시도 jobs:retry는 상한이 없다) */
export const MAX_ORPHAN_GENERATION = 8

/** 큐가 그 세대를 더는 처리하지 않는 상태: 끝난 기록(완료·실패). 기록 없음(null)도 같다 */
const FINISHED_QUEUE_STATES: readonly string[] = ['completed', 'failed']

/**
 * 고아 판정.
 * - 그 세대 jobId의 기록이 없거나(Redis 데이터 유실·보존 기간 만료) 끝났으면(completed·failed) 고아다.
 *   워커는 DB가 종료·다른 세대일 때만 큐 잡을 끝내고(ACK) 그 밖은 미루므로, 비종료 같은 세대의 끝난 기록은
 *   DB를 바꾸지 못한 세대다(예: 미룸 쓰기 실패로 failed).
 * - 그 밖(waiting·delayed·active 등)은 큐가 아직 처리할 잡이라 건드리지 않는다.
 * - 고아면 세대를 하나 올린다. 이미 상한 세대면 올리지 않고 exhausted다.
 */
export function decideOrphan(generation: number, queueState: QueueJobState): OrphanDecision {
  if (queueState !== null && !FINISHED_QUEUE_STATES.includes(queueState)) {
    return { outcome: 'live' }
  }
  if (generation >= MAX_ORPHAN_GENERATION) return { outcome: 'exhausted' }
  return { outcome: 'requeue' }
}
