// 작업 큐 포트와 BullMQ(Redis) 어댑터. jobs 역할의 relay(발행)와 reconciler(상태 조회)만 쓴다. 수신·claim은 워커가 한다.
import {
  DISPATCH_JOB_NAME,
  type DispatchPayload,
  dispatchJobId,
  FRESH_QUEUE,
} from '@aitube/job-contracts'
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'
import { type JobState, type JobsOptions, Queue } from 'bullmq'
import { Redis } from 'ioredis'
import type { RedisConfig } from '../../../common/config/api-config.js'
import { REDIS_CONFIG } from '../../../common/config/api-config.module.js'

/** 발행된 큐 잡의 BullMQ 상태 */
export type DispatchJobState = JobState

export interface JobQueuePort {
  /** 잡 식별자를 발행한다. 같은 jobKey·generation 재발행은 같은 jobId라 큐에 1개만 남는다 */
  publish(payload: DispatchPayload): Promise<void>
  /** 그 세대 jobId의 BullMQ 상태. 기록이 없으면 null */
  findDispatchJobState(payload: DispatchPayload): Promise<DispatchJobState | null>
}

/** 큐 발행 포트 DI 토큰: `@Inject(JOB_QUEUE) queue: JobQueuePort` */
export const JOB_QUEUE = Symbol('JOB_QUEUE')

const DAY_SECONDS = 24 * 60 * 60

/**
 * 잡 옵션. 실행 재시도는 db(generation)에서 관리하므로 BullMQ 재시도는 끈다(attempts 1).
 * 완료·실패 기록 보존: relay 재발행(커밋 실패 후 다음 주기)이 같은 jobId로 흡수되려면 기록이 남아 있어야 한다.
 * reconciler는 기록이 없거나 끝난(completed·failed) 세대를 같은 고아로 보므로 보존 기간은 판정에 영향이 없다. 완료 7일·실패 30일(조사용) 보존하고, Redis(maxmemory 256mb, noeviction)를
 * 채우지 않게 개수 상한 10,000을 둔다. 제거는 BullMQ가 잡이 끝날 때 판정한다(별도 타이머 없음).
 */
// biome-ignore-start lint/style/noMagicNumbers: 이름 상수의 단위 계산(code-style 3.7 준수)
export const DISPATCH_JOB_OPTIONS = {
  attempts: 1,
  removeOnComplete: { age: 7 * DAY_SECONDS, count: 10_000 },
  removeOnFail: { age: 30 * DAY_SECONDS, count: 10_000 },
} as const satisfies JobsOptions
// biome-ignore-end lint/style/noMagicNumbers: 이름 상수 구간 끝

/** 로그에 실어도 안전한 오류 코드(ECONNREFUSED·ETIMEDOUT 등)와 오류 이름 */
const ERROR_CODE_PATTERN = /^[A-Z0-9_]+$/
const ERROR_NAME_PATTERN = /^[A-Za-z]+$/

/** BullMQ getJobState가 기록 없는 jobId에 돌려주는 값 */
const UNKNOWN_JOB_STATE = 'unknown'

/** Redis 재연결 간격: 시도마다 200ms씩 늘리고 2초에서 멈춘다 */
const RECONNECT_STEP_MS = 200
const RECONNECT_MAX_MS = 2000

/** 발행·조회 실패. 메시지는 오류 코드만 담는다(접속 URL·비밀번호·원본 예외 없음, cause 없음) */
export class JobQueueError extends Error {}

/**
 * BullMQ 어댑터. Redis 연결과 Queue는 첫 발행 때 만든다(부팅 때 연결하지 않음).
 * - 오프라인 큐를 끄고(enableOfflineQueue: false) 명령 시간 제한을 둬, Redis 장애 시 발행이 대기하지 않고 실패한다.
 *   첫 연결 전에는 BullMQ가 ready를 기다리므로 발행 전체에도 같은 상한을 둔다. 상한을 넘겨 실패로 본 발행이 나중에
 *   성공해도, 롤백된 행을 다음 주기에 같은 jobId로 다시 발행하므로 큐에는 1개만 남는다.
 * - 재연결은 ioredis가 계속 시도한다. 연결 오류는 코드만 로그로 남기고, 상태가 바뀔 때 한 번만 남긴다.
 */
@Injectable()
export class BullMqJobQueue implements JobQueuePort, OnApplicationShutdown {
  readonly #logger = new Logger('JobQueue')
  #redis: Redis | undefined
  #queue: Queue | undefined
  #lastErrorCode: string | null = null

  constructor(@Inject(REDIS_CONFIG) private readonly config: RedisConfig) {}

  async publish(payload: DispatchPayload): Promise<void> {
    const add = this.#getQueue().add(DISPATCH_JOB_NAME, payload, {
      ...DISPATCH_JOB_OPTIONS,
      jobId: dispatchJobId(payload),
    })
    await this.#withinTimeout(add, '큐 발행')
  }

  async findDispatchJobState(payload: DispatchPayload): Promise<DispatchJobState | null> {
    const state = await this.#withinTimeout(
      this.#getQueue().getJobState(dispatchJobId(payload)),
      '큐 조회',
    )
    return state === UNKNOWN_JOB_STATE ? null : state
  }

  async onApplicationShutdown(): Promise<void> {
    try {
      await this.#queue?.close()
    } finally {
      this.#redis?.disconnect()
      this.#logger.log('큐 연결 종료')
    }
  }

  #getQueue(): Queue {
    if (this.#queue) return this.#queue
    const redis = new Redis(this.config.url, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: this.config.commandTimeoutMs,
      connectTimeout: this.config.commandTimeoutMs,
      retryStrategy: (times) => Math.min(times * RECONNECT_STEP_MS, RECONNECT_MAX_MS),
    })
    redis.on('error', (error) => this.#logConnectionError(error))
    redis.on('ready', () => {
      if (this.#lastErrorCode !== null) this.#logger.log('Redis 연결 복구')
      this.#lastErrorCode = null
    })
    const queue = new Queue(FRESH_QUEUE, { connection: redis })
    queue.on('error', (error) => this.#logConnectionError(error))
    this.#redis = redis
    this.#queue = queue
    return queue
  }

  /** 명령 시간 제한(commandTimeoutMs) 안에 끝나지 않거나 실패하면 코드만 담은 JobQueueError로 던진다 */
  async #withinTimeout<T>(command: Promise<T>, action: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new JobQueueError(`${action} 시간 초과`)),
        this.config.commandTimeoutMs,
      )
    })
    try {
      return await Promise.race([command, timeout])
    } catch (error) {
      command.catch(() => {}) // 시간 초과 뒤 늦게 끝난 명령의 거부는 무시(발행은 다음 주기 재발행이 흡수)
      throw error instanceof JobQueueError
        ? error
        : new JobQueueError(`${action} 실패(코드 ${readQueueErrorCode(error)})`)
    } finally {
      clearTimeout(timer)
    }
  }

  #logConnectionError(error: unknown): void {
    const code = readQueueErrorCode(error)
    if (code === this.#lastErrorCode) return
    this.#lastErrorCode = code
    this.#logger.warn(`Redis 연결 오류(코드 ${code}). 재연결을 시도합니다.`)
  }
}

/** 오류 코드만 꺼낸다(ECONNREFUSED·ETIMEDOUT 등). 메시지에는 호스트·포트가 섞일 수 있어 쓰지 않는다 */
function readQueueErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string' && ERROR_CODE_PATTERN.test(code)) return code
  const name = (error as { name?: unknown } | null)?.name
  return typeof name === 'string' && ERROR_NAME_PATTERN.test(name) ? name : '알 수 없음'
}
