// claim 결과별 BullMQ 처리. 응답표·로그 규칙은 docs/standards/backend-structure.md §12가 정본이다.
import type { ClaimGranted, DispatchPayload } from '@aitube/job-contracts'
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import type { WorkerConfig } from '../../common/config/worker-config.js'
import { WORKER_CONFIG } from '../../common/config/worker-config.module.js'
import { JobApiClient, JobApiError } from './client/job-api.client.js'
import {
  type DelayDisposition,
  type JobDisposition,
  JobQueueConsumer,
} from './client/job-queue.client.js'

/** 잡 실행 결과: completed = complete 영수증을 받음, failed = 영구 실패를 fail로 기록함. 둘 다 ACK한다 */
export type JobRunOutcome = 'completed' | 'failed'

/**
 * 잡 실행 포트: claim으로 받은 lease로 잡을 실행한다. 정상 반환(완료·영구 실패 기록)이면 BullMQ 잡을 ACK하고,
 * 던지면 미룬다. signal은 워커 종료 신호다
 */
export interface JobRunner {
  run(lease: ClaimGranted, signal: AbortSignal): Promise<JobRunOutcome>
}

/** 잡 로그 공통 구조화 필드(OpenTelemetry 식 점 키) */
interface JobLogFields {
  'job.id': string
  'job.generation': number
}

/** 잡 실행 포트 DI 토큰: `@Inject(JOB_RUNNER) runner: JobRunner` */
export const JOB_RUNNER = Symbol('JOB_RUNNER')

const ACK: JobDisposition = { action: 'ack' }
/** 미룸 간격에 더하는 지터의 최대 비율: 장애 복구 직후 미뤄 둔 잡들이 한꺼번에 claim하지 않게 한다 */
const RETRY_JITTER_RATIO = 0.5
const MS_PER_SECOND = 1000

/**
 * fresh 큐 소비(§12). 401은 재시도로 풀리지 않아 프로세스를 끝내야 한다: waitForUnauthorized()로 먼저 알리고,
 * main의 app.close()가 진행 중인 그 잡의 미룸 기록을 기다린 뒤 종료한다.
 */
@Injectable()
export class JobConsumerService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #logger = new Logger('JobConsumer')
  readonly #unauthorized = Promise.withResolvers<void>()

  constructor(
    private readonly queue: JobQueueConsumer,
    private readonly api: JobApiClient,
    @Inject(JOB_RUNNER) private readonly runner: JobRunner,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.queue.start((payload, signal) => this.#decideDisposition(payload, signal))
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.queue.close()
  }

  /** claim이 401(워커 토큰 폐기·미등록)을 받으면 끝나는 Promise */
  waitForUnauthorized(): Promise<void> {
    return this.#unauthorized.promise
  }

  async #decideDisposition(payload: DispatchPayload, signal: AbortSignal): Promise<JobDisposition> {
    const fields: JobLogFields = { 'job.id': payload.jobKey, 'job.generation': payload.generation }
    try {
      return await this.#claimAndRun(payload, signal, fields)
    } catch (error) {
      const delay = this.#delayWithBackoff()
      const cause =
        error instanceof JobApiError ? `api 클라이언트 오류(${error.message})` : '실행 오류'
      this.#logger.error({ ...fields, msg: `${cause}, ${formatUntil(delay)}까지 미룸` })
      return delay
    }
  }

  async #claimAndRun(
    payload: DispatchPayload,
    signal: AbortSignal,
    fields: JobLogFields,
  ): Promise<JobDisposition> {
    const result = await this.api.claim(payload.jobKey, payload.generation)
    switch (result.outcome) {
      case 'granted': {
        const { lease } = result
        // 시스템 시각 보정에 흔들리지 않게 단조 시계로 잰다
        const startedAt = performance.now()
        this.#logger.log({
          ...fields,
          'video.id': lease.videoId,
          'job.type': lease.kind,
          'lease.epoch': lease.leaseEpoch,
          msg: '시작',
        })
        const outcome = await this.runner.run(lease, signal)
        const elapsed = formatElapsed(performance.now() - startedAt)
        this.#logger.log({
          ...fields,
          msg: `${outcome === 'completed' ? '실행 완료' : '영구 실패 기록'}(소요 ${elapsed}), ACK`,
        })
        return ACK
      }
      case 'superseded':
        this.#logger.log({ ...fields, msg: 'superseded, ACK' })
        return ACK
      case 'failed':
        // 시도 상한·영구 실패로 끝난 잡이다. 운영자 재시도(api CLI jobs:retry)는 새 세대로 다시 발행된다
        this.#logger.warn({ ...fields, msg: 'failed, ACK' })
        return ACK
      case 'not-found':
        // DB가 기준이다. DB에 없는 잡은 미뤄 둬도 끝나지 않는다
        this.#logger.warn({ ...fields, msg: 'not-found, ACK' })
        return ACK
      case 'lease-active':
        return this.#logDelay(fields, result.outcome, {
          action: 'delay',
          until: Date.parse(result.retryAt),
        })
      case 'unavailable':
        return this.#logDelay(fields, result.outcome, this.#delayWithBackoff())
      case 'unauthorized':
        this.#unauthorized.resolve()
        return this.#logDelay(fields, result.outcome, this.#delayWithBackoff())
    }
  }

  #logDelay(fields: JobLogFields, outcome: string, delay: DelayDisposition): JobDisposition {
    this.#logger.warn({ ...fields, msg: `${outcome}, ${formatUntil(delay)}까지 미룸` })
    return delay
  }

  /** 지금 + 기본 간격 + 지터(기본 간격의 0~50%) */
  #delayWithBackoff(): DelayDisposition {
    const base = this.config.queue.retryDelayMs
    const jitter = Math.floor(Math.random() * base * RETRY_JITTER_RATIO)
    return { action: 'delay', until: Date.now() + base + jitter }
  }
}

/** 로그용 소요 시간(초, 소수 첫째 자리) */
function formatElapsed(ms: number): string {
  return `${(ms / MS_PER_SECOND).toFixed(1)}s`
}

function formatUntil(delay: DelayDisposition): string {
  return new Date(delay.until).toISOString()
}
