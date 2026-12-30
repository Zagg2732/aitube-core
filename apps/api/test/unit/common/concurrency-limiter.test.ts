import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ConcurrencyLimiter,
  type ReleaseSlot,
} from '../../../src/common/util/concurrency-limiter.js'

const LIMITS = { maxConcurrency: 2, queueLimit: 2, queueTimeoutMs: 1000 }

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('동시 실행 한도(ConcurrencyLimiter)', () => {
  it('한도까지는 바로 자리를 주고, 넘친 요청은 기다렸다가 자리가 나면 들어온 순서대로 받는다', async () => {
    const limiter = new ConcurrencyLimiter(LIMITS)
    const first = await acquireSlot(limiter)
    await acquireSlot(limiter)
    const granted: string[] = []
    const third = limiter.acquire().then((release) => {
      if (release !== null) granted.push('third')
      return release
    })
    const fourth = limiter.acquire().then((release) => {
      if (release !== null) granted.push('fourth')
      return release
    })

    await vi.advanceTimersByTimeAsync(LIMITS.queueTimeoutMs - 1)
    expect(granted).toEqual([])

    first()
    await expect(third).resolves.toBeTypeOf('function')
    expect(granted).toEqual(['third'])
    // 받은 자리는 대기 시간이 지나도 빼앗기지 않는다
    await vi.advanceTimersByTimeAsync(LIMITS.queueTimeoutMs)
    expect(granted).toEqual(['third'])
    await expect(fourth).resolves.toBeNull()
  })

  it('대기열이 가득 차면 기다리지 않고 바로 거절한다(null)', async () => {
    const limiter = new ConcurrencyLimiter(LIMITS)
    await acquireSlot(limiter)
    await acquireSlot(limiter)
    void limiter.acquire()
    void limiter.acquire()

    await expect(limiter.acquire()).resolves.toBeNull()
  })

  it('대기 시간을 넘긴 요청은 거절되고 대기열에서 빠져, 다음 반환은 자리 수를 줄인다(자리가 새지 않는다)', async () => {
    const limiter = new ConcurrencyLimiter({ ...LIMITS, maxConcurrency: 1 })
    const running = await acquireSlot(limiter)
    const waiting = limiter.acquire()

    await vi.advanceTimersByTimeAsync(LIMITS.queueTimeoutMs)
    await expect(waiting).resolves.toBeNull()

    running()
    const next = limiter.acquire()
    await vi.advanceTimersByTimeAsync(LIMITS.queueTimeoutMs)
    await expect(next).resolves.toBeTypeOf('function')
  })
})

async function acquireSlot(limiter: ConcurrencyLimiter): Promise<ReleaseSlot> {
  const release = await limiter.acquire()
  if (release === null) throw new Error('자리를 받지 못했습니다')
  return release
}
