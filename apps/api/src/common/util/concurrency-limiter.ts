// 프로세스 안 동시 실행 한도(세마포어): 자리가 있으면 바로, 없으면 FIFO 대기열에서 정해진 시간까지 기다린다.
// 대기열이 가득 찼거나 기다림이 시간을 넘기면 자리를 주지 않는다(null). 호출 측이 받은 release를 실행이 끝날 때(성공·실패 모두) 한 번 부른다.

export interface ConcurrencyLimits {
  readonly maxConcurrency: number
  readonly queueLimit: number
  readonly queueTimeoutMs: number
}

/** 받은 자리를 돌려준다 */
export type ReleaseSlot = () => void

interface Waiter {
  readonly grant: () => void
  readonly timer: NodeJS.Timeout
}

export class ConcurrencyLimiter {
  readonly #limits: ConcurrencyLimits
  readonly #waiters: Waiter[] = []
  #running = 0

  constructor(limits: ConcurrencyLimits) {
    this.#limits = limits
  }

  /** 자리를 받으면 그 자리의 release, 대기열이 가득 찼거나 대기 시간을 넘기면 null */
  acquire(): Promise<ReleaseSlot | null> {
    if (this.#running < this.#limits.maxConcurrency) {
      this.#running += 1
      return Promise.resolve(() => this.#release())
    }
    if (this.#waiters.length >= this.#limits.queueLimit) return Promise.resolve(null)
    return new Promise((resolve) => {
      const waiter: Waiter = {
        grant: () => resolve(() => this.#release()),
        timer: setTimeout(() => {
          this.#waiters.splice(this.#waiters.indexOf(waiter), 1)
          resolve(null)
        }, this.#limits.queueTimeoutMs),
      }
      this.#waiters.push(waiter)
    })
  }

  /** 기다리는 요청이 있으면 자리를 바로 넘기고(실행 수 그대로), 없으면 실행 수를 줄인다 */
  #release(): void {
    const next = this.#waiters.shift()
    if (next === undefined) {
      this.#running -= 1
      return
    }
    clearTimeout(next.timer)
    next.grant()
  }
}
