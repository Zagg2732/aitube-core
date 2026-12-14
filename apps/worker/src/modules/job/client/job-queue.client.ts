// fresh 큐 BullMQ 소비 어댑터. 처리 계약(ACK·미룸, failed 금지)은 docs/standards/backend-structure.md §12가 정본이다.
import { type DispatchPayload, FRESH_QUEUE } from '@aitube/job-contracts'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { DelayedError, type Job, Worker } from 'bullmq'
import { Redis } from 'ioredis'
import type { WorkerConfig } from '../../../common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../common/config/worker-config.module.js'

/** until(epoch ms)까지 잡을 미룬다 */
export interface DelayDisposition {
  action: 'delay'
  until: number
}

/** 잡 처리 결과: ACK(완료 처리) 또는 미룸 */
export type JobDisposition = { action: 'ack' } | DelayDisposition

/** 잡 하나를 처리하는 함수. 던지지 않고 결과로 돌려준다. signal은 소비자 종료(close)가 시작되면 abort된다 */
export type DispatchHandler = (
  payload: DispatchPayload,
  signal: AbortSignal,
) => Promise<JobDisposition>

/** api LEASE_TTL_MS 기본값과 같게 둬, stalled 재전달이 lease 만료 무렵에 일어나 423 왕복 없이 재claim되게 한다(§12) */
const LOCK_DURATION_MS = 60_000
/** 상한을 넘으면 BullMQ가 잡을 failed로 보내므로 사실상 무제한으로 둔다(§12) */
const MAX_STALLED_COUNT = Number.MAX_SAFE_INTEGER

/** 로그에 실어도 안전한 오류 코드(ECONNREFUSED 등)와 오류 이름 */
const ERROR_CODE_PATTERN = /^[A-Z0-9_]+$/
const ERROR_NAME_PATTERN = /^[A-Za-z]+$/

/** Redis 재연결 간격: 시도마다 200ms씩 늘리고 2초에서 멈춘다(api 발행 어댑터와 같다) */
const RECONNECT_STEP_MS = 200
const RECONNECT_MAX_MS = 2000

/**
 * fresh 큐 소비자(동시 실행 1). Redis 연결은 start()에서 만든다. 연결 오류는 코드만 로그로 남기고(URL·비밀번호 없음)
 * ioredis가 계속 재연결한다.
 */
@Injectable()
export class JobQueueConsumer {
  readonly #logger = new Logger('JobQueue')
  #redis: Redis | undefined
  #worker: Worker<DispatchPayload> | undefined
  #closing: Promise<void> | undefined
  readonly #stopping = new AbortController()
  #lastErrorCode: string | null = null
  #hasConnected = false

  constructor(@Inject(WORKER_CONFIG) private readonly config: WorkerConfig) {}

  start(handler: DispatchHandler): void {
    const redis = new Redis(this.config.redis.url, {
      // BullMQ Worker의 블로킹 연결 요구 사항
      maxRetriesPerRequest: null,
      retryStrategy: (times) => Math.min(times * RECONNECT_STEP_MS, RECONNECT_MAX_MS),
    })
    redis.on('error', (error) => this.#logConnectionError(error))
    redis.on('ready', () => {
      if (this.#lastErrorCode !== null) this.#logger.log('Redis 연결 복구')
      this.#lastErrorCode = null
      this.#hasConnected = true
    })
    const worker = new Worker<DispatchPayload>(
      FRESH_QUEUE,
      (job, token) => applyDisposition(job, token, this.#stopping.signal, handler),
      {
        connection: redis,
        concurrency: 1,
        lockDuration: LOCK_DURATION_MS,
        maxStalledCount: MAX_STALLED_COUNT,
      },
    )
    worker.on('error', (error) => this.#logConnectionError(error))
    this.#redis = redis
    this.#worker = worker
  }

  /** 새 잡 수신을 멈추고 진행 중인 잡에 종료를 알린 뒤(signal abort) 그 잡이 끝나기를 기다려 연결을 닫는다. 여러 번 불러도 한 번만 닫는다 */
  close(): Promise<void> {
    this.#closing ??= this.#closeWorker()
    return this.#closing
  }

  async #closeWorker(): Promise<void> {
    this.#stopping.abort()
    try {
      // 한 번도 연결되지 않은 Redis에서는 BullMQ의 진행 중 잡 대기가 연결 준비를 기다리며 끝나지 않는다.
      // 그때는 받은 잡이 없으므로 기다리지 않고 닫는다(연결된 뒤의 장애에서는 정상 close가 끝난다)
      await this.#worker?.close(!this.#hasConnected)
    } finally {
      this.#redis?.disconnect()
    }
  }

  #logConnectionError(error: unknown): void {
    const code = readQueueErrorCode(error)
    if (code === this.#lastErrorCode) return
    this.#lastErrorCode = code
    this.#logger.warn(`Redis 연결 오류(코드 ${code}). 재연결을 시도합니다.`)
  }
}

/** 오류 코드만 꺼낸다. 메시지에는 호스트·포트가 섞일 수 있어 쓰지 않는다(다운로드 슬롯의 Redis 오류도 같다) */
export function readQueueErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string' && ERROR_CODE_PATTERN.test(code)) return code
  const name = (error as { name?: unknown } | null)?.name
  return typeof name === 'string' && ERROR_NAME_PATTERN.test(name) ? name : '알 수 없음'
}

/** 처리 결과를 BullMQ 동작으로 옮긴다. DelayedError는 BullMQ가 실패로 세지 않는 미룸 신호다 */
async function applyDisposition(
  job: Job<DispatchPayload>,
  token: string | undefined,
  signal: AbortSignal,
  handler: DispatchHandler,
): Promise<void> {
  const disposition = await handler(job.data, signal)
  if (disposition.action === 'ack') return
  await job.moveToDelayed(disposition.until, token)
  throw new DelayedError()
}
