// 워커 전체 YouTube 다운로드 동시 1건 슬롯(모든 워커가 공유하는 Redis 키 하나).
// 잡 자식은 Redis에 붙지 않는다(자식 최소 환경, §12): 자식이 IPC로 요청하면 부모(이 클라이언트)가 잡고 놓는다.
// 키는 SET NX PX로 잡고, 잡은 동안 만료의 1/3마다 소유자 확인 후 갱신하며, 놓을 때도 소유자를 확인한다.
// 놓을 때 키를 지우지 않고 간격 표시값으로 바꿔 간격(gapMs) 동안 남긴다: 앞 다운로드가 끝난 뒤 간격 동안 어느 워커도 다음 다운로드를 시작하지 못한다.
// 워커가 죽거나 해제가 실패하면 만료(ttlMs)로 풀린다(이때는 간격을 보장하지 않는다).
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'
import { Redis } from 'ioredis'
import type { WorkerConfig } from '../../../common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../common/config/worker-config.module.js'
import { readQueueErrorCode } from './job-queue.client.js'

/** 잡은 슬롯. 놓기는 처음 부른 것만 반영되고 여러 번 불러도 된다 */
export interface DownloadSlotHold {
  /** 다운로드를 끝내고 놓는다: 간격 동안 다른 워커가 잡지 못한다 */
  release(): Promise<void>
  /** 다운로드를 시작하지 않고 놓는다(허가 전에 자식이 끝남): 간격 없이 지운다 */
  discard(): Promise<void>
}

/** 소유자일 때만 만료를 늘린다(1 = 연장, 0 = 이미 잃음) */
export const RENEW_IF_OWNER_SCRIPT = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return 0`
/**
 * 소유자일 때만 값을 간격 표시값(ARGV[2])으로 바꾸고 만료를 간격(ARGV[3])으로 둔다(1 = 놓음, 0 = 이미 잃음).
 * 표시값은 어떤 소유자 토큰과도 같지 않아, 놓은 뒤 늦게 도착한 원 소유자의 갱신·해제가 간격을 늘리거나 줄이거나 지우지 않는다.
 * 소유자 확인은 만료 뒤 다른 워커가 잡은 슬롯을 덮지 않게 한다
 */
export const RELEASE_WITH_GAP_IF_OWNER_SCRIPT = `if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]) return 1 end return 0`
/** 소유자일 때만 지운다(간격 없음): 허가 전에 끝나 다운로드하지 않은 슬롯 */
const DISCARD_IF_OWNER_SCRIPT = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`
/** 간격 중 키의 값: 소유자 토큰(UUID)과 겹치지 않는다 */
export const DOWNLOAD_SLOT_GAP_MARKER = 'gap'
/** 갱신 간격 = 만료 / 이 값 */
const RENEW_DIVISOR = 3

/** Redis 재연결 간격: 큐 소비자와 같다 */
const RECONNECT_STEP_MS = 200
const RECONNECT_MAX_MS = 2000

@Injectable()
export class DownloadSlotClient implements OnApplicationShutdown {
  readonly #logger = new Logger('DownloadSlot')
  /** 첫 요청 때 연결한다(전사 잡의 캐시 미적중만 쓴다) */
  #redis: Redis | undefined

  constructor(@Inject(WORKER_CONFIG) private readonly config: WorkerConfig) {}

  /**
   * 슬롯을 잡을 때까지 retryMs 간격으로 다시 시도한다. stop이 abort되면(자식 종료: deadline·종료 신호 포함) AbortError로 끝난다.
   * 잡으면 놓을 때까지 만료를 갱신한다. Redis 오류는 코드만 경고로 남기고 다시 시도한다.
   * 대기 로그는 처음 한 번과 획득 때만 남긴다(간격 동안 재시도마다 남기지 않는다)
   */
  async acquire(label: string, stop: AbortSignal): Promise<DownloadSlotHold> {
    const owner = randomUUID()
    let hasWaited = false
    while (!(await this.#trySet(owner, label))) {
      if (!hasWaited) {
        this.#logger.log(`${label}: 다운로드 슬롯 대기(다운로드·간격 중이거나 Redis 장애)`)
      }
      hasWaited = true
      await sleep(this.config.downloadSlot.retryMs, undefined, { signal: stop })
    }
    if (hasWaited) this.#logger.log(`${label}: 다운로드 슬롯 획득`)
    const renewal = new AbortController()
    void this.#renewUntilReleased(owner, label, renewal.signal).catch(() => {})
    let releasing: Promise<void> | undefined
    const settle = (shouldKeepGap: boolean) => {
      renewal.abort()
      releasing ??= this.#release(owner, label, shouldKeepGap)
      return releasing
    }
    return { release: () => settle(true), discard: () => settle(false) }
  }

  onApplicationShutdown(): void {
    this.#redis?.disconnect()
  }

  async #trySet(owner: string, label: string): Promise<boolean> {
    const { key, ttlMs } = this.config.downloadSlot
    try {
      return (await this.#getRedis().set(key, owner, 'PX', ttlMs, 'NX')) === 'OK'
    } catch (error) {
      this.#logger.warn(`${label}: 다운로드 슬롯 요청 실패(코드 ${readQueueErrorCode(error)})`)
      return false
    }
  }

  /** 만료의 1/3마다 갱신한다. 놓으면(stop abort) 대기 중인 sleep이 AbortError로 끝난다 */
  async #renewUntilReleased(owner: string, label: string, stop: AbortSignal): Promise<void> {
    do {
      await sleep(this.config.downloadSlot.ttlMs / RENEW_DIVISOR, undefined, { signal: stop })
    } while (await this.#renew(owner, label))
  }

  /**
   * 소유자일 때만 만료를 늘린다. 갱신했거나 일시 오류면 true(계속 갱신).
   * 이미 잃었으면(Redis 장애가 만료보다 길었음) 경고하고 false: 다운로드는 그대로 끝낸다
   */
  async #renew(owner: string, label: string): Promise<boolean> {
    const { key, ttlMs } = this.config.downloadSlot
    try {
      if ((await this.#getRedis().eval(RENEW_IF_OWNER_SCRIPT, 1, key, owner, ttlMs)) === 1) {
        return true
      }
      this.#logger.warn(`${label}: 다운로드 슬롯 만료됨(갱신 전에 풀림)`)
      return false
    } catch (error) {
      this.#logger.warn(`${label}: 다운로드 슬롯 갱신 실패(코드 ${readQueueErrorCode(error)})`)
      return true
    }
  }

  /** 실패는 경고만 남긴다: 만료로 풀린다(간격 보장 없음) */
  async #release(owner: string, label: string, shouldKeepGap: boolean): Promise<void> {
    const { key, gapMs } = this.config.downloadSlot
    try {
      if (shouldKeepGap) {
        await this.#getRedis().eval(
          RELEASE_WITH_GAP_IF_OWNER_SCRIPT,
          1,
          key,
          owner,
          DOWNLOAD_SLOT_GAP_MARKER,
          gapMs,
        )
      } else {
        await this.#getRedis().eval(DISCARD_IF_OWNER_SCRIPT, 1, key, owner)
      }
    } catch (error) {
      this.#logger.warn(`${label}: 다운로드 슬롯 해제 실패(코드 ${readQueueErrorCode(error)})`)
    }
  }

  #getRedis(): Redis {
    if (this.#redis) return this.#redis
    const redis = new Redis(this.config.redis.url, {
      retryStrategy: (times) => Math.min(times * RECONNECT_STEP_MS, RECONNECT_MAX_MS),
    })
    // 연결 오류는 같은 Redis를 쓰는 큐 소비자가 코드로 남기고, 명령 실패는 호출한 쪽이 코드만 남긴다
    redis.on('error', () => {})
    this.#redis = redis
    return redis
  }
}
