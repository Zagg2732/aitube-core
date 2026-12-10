// reconciler 고아 판정(domain/reconcile.ts) 분기 망라. DB 후보 조건과 조건부 UPDATE는 test/db/pipeline-reconcile.db.test.ts.
import { describe, expect, it } from 'vitest'
import {
  decideOrphan,
  MAX_ORPHAN_GENERATION,
} from '../../../src/modules/pipeline/domain/reconcile.js'

describe('고아 판정(decideOrphan)', () => {
  it.each(['waiting', 'delayed', 'active'])(
    'BullMQ가 그 세대를 아직 처리할 상태(%s)면 건드리지 않는다',
    (queueState) => {
      expect(decideOrphan(1, queueState)).toEqual({ outcome: 'live' })
    },
  )

  it.each([
    [null, '기록 없음(Redis 데이터 유실)'],
    ['failed', '미룸 쓰기 실패로 failed'],
    ['completed', '끝난 기록'],
  ] as const)('BullMQ 상태 %j(%s)면 고아라 새 세대로 다시 대기시킨다', (queueState, _cause) => {
    expect(decideOrphan(1, queueState)).toEqual({ outcome: 'requeue' })
  })

  it('세대 상한 직전(7)은 올리고, 상한 세대(8)와 운영자 재시도로 넘은 세대(9)는 올리지 않고 FAILED로 끝낸다', () => {
    expect(MAX_ORPHAN_GENERATION).toBe(8)
    expect(decideOrphan(7, null)).toEqual({ outcome: 'requeue' })
    expect(decideOrphan(8, null)).toEqual({ outcome: 'exhausted' })
    expect(decideOrphan(9, 'failed')).toEqual({ outcome: 'exhausted' })
    // 상한 세대라도 큐에 살아 있으면 건드리지 않는다
    expect(decideOrphan(8, 'waiting')).toEqual({ outcome: 'live' })
  })
})
