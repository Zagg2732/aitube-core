// 작업 큐 발행 포트와 BullMQ(Redis) 어댑터. relay(jobs 역할)만 쓴다. 발행 외(수신·claim)는 워커 Ticket(14·16) 범위다.
import {
  DISPATCH_JOB_NAME,
  type DispatchPayload,
  dispatchJobId,
  dispatchPayloadSchema,
  FRESH_QUEUE,
} from '@aitube/job-contracts'
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'
import { type JobsOptions, Queue } from 'bullmq'
import { Redis } from 'ioredis'
import type { RedisConfig } from '../../../common/config/api-config.js'
import { REDIS_CONFIG } from '../../../common/config/api-config.module.js'

/** 큐 발행 포트 DI 토큰: `@Inject(JOB_QUEUE) queue: JobQueuePort` */
export const JOB_QUEUE = Symbol('JOB_QUEUE')

export interface JobQueuePort {
  /** 잡 식별자를 발행한다. 같은 jobKey·generation 재발행은 같은 jobId라 큐에 1개만 남는다 */
  publish(payload: DispatchPayload): Promise<void>
}

/** 발행 실패. 메시지는 오류 코드만 담는다(접속 URL·비밀번호·원본 예외 없음, cause 없음) */
export class JobQueueError extends Error {}

const DAY_SECONDS = 24 * 60 * 60

/**
 * 잡 옵션. 실행 재시도는 db(generation)에서 관리하므로 BullMQ 재시도는 끈다(attempts 1).
 * 완료·실패 기록 보존: reconciler(19)가 getJob(jobId)로 "발행됐고 끝났는지"를 판정하고, relay 재발행(커밋 실패 후 다음 주기)이
 * 같은 jobId로 흡수되려면 기록이 남아 있어야 한다. 완료 7일·실패 30일(조사용) 보존하고, Redis(maxmemory 256mb, noeviction)를
 * 채우지 않게 개수 상한 10,000을 둔다. 제거는 BullMQ가 잡이 끝날 때 판정한다(별도 타이머 없음).
 */
export const DISPATCH_JOB_OPTIONS = {
  attempts: 1,
  removeOnComplete: { age: 7 * DAY_SECONDS, count: 10_000 },
  removeOnFail: { age: 30 * DAY_SECONDS, count: 10_000 },
} as const satisfies JobsOptions

/** 오류 코드만 꺼낸다(ECONNREFUSED·ETIMEDOUT 등). 메시지에는 호스트·포트가 섞일 수 있어 쓰지 않는다 */
export function queueErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string' && /^[A-Z0-9_]+$/.test(code)) return code
  const name = (error as { name?: unknown } | null)?.name
  return typeof name === 'string' && /^[A-Za-z]+$/.test(name) ? name : '알 수 없음'
}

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
    const parsed = dispatchPayloadSchema.safeParse(payload)
    if (!parsed.success) throw new JobQueueError('큐 페이로드 형식 오류(jobKey·generation)')
    const data = parsed.data
    const add = this.#getQueue().add(DISPATCH_JOB_NAME, data, {
      ...DISPATCH_JOB_OPTIONS,
      jobId: dispatchJobId(data),
    })
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new JobQueueError('큐 발행 시간 초과')),
        this.config.commandTimeoutMs,
      )
    })
    try {
      await Promise.race([add, timeout])
    } catch (error) {
      add.catch(() => {}) // 시간 초과 뒤 늦게 끝난 발행의 거부는 무시(다음 주기 재발행이 흡수)
      throw error instanceof JobQueueError
        ? error
        : new JobQueueError(`큐 발행 실패(코드 ${queueErrorCode(error)})`)
    } finally {
      clearTimeout(timer)
    }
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
      retryStrategy: (times) => Math.min(times * 200, 2000),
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

  #logConnectionError(error: unknown): void {
    const code = queueErrorCode(error)
    if (code === this.#lastErrorCode) return
    this.#lastErrorCode = code
    this.#logger.warn(`Redis 연결 오류(코드 ${code}). 재연결을 시도합니다.`)
  }
}
