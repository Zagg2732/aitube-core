import { transcribeJobKey, transcribeJobParamsSchema } from '@aitube/job-contracts'
import {
  BadRequestException,
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import type { RelayConfig } from '../../common/config/api-config.js'
import { RELAY_CONFIG } from '../../common/config/api-config.module.js'
import { DbWriteError } from '../../common/database/db-write.js'
import { JOB_QUEUE, JobQueueError, type JobQueuePort } from './client/job-queue.client.js'
import type { SubmitJobBody, SubmitJobResponse } from './dto/submit-job.dto.js'
import { PipelineRepository } from './repository/pipeline.repository.js'

@Injectable()
export class PipelineService {
  constructor(private readonly repository: PipelineRepository) {}

  /**
   * 전사 잡을 제출한다. 계약 스키마로 검증한 파라미터만 저장하고, 같은 영상·모델은 같은 job_key라 한 번만 만든다.
   * 잡과 outbox 행은 한 트랜잭션에서 쓴다(큐 발행은 relay가 커밋 뒤에 한다).
   */
  async submitJob(body: SubmitJobBody): Promise<SubmitJobResponse> {
    const parsed = transcribeJobParamsSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException('전사 잡 파라미터 형식이 아닙니다.')
    const params = parsed.data
    const jobKey = transcribeJobKey(params)
    const created = await this.repository.insertQueuedJob({
      jobKey,
      kind: 'transcribe',
      videoId: params.videoId,
      params,
    })
    return { jobKey, created }
  }
}

/** 로그에 남겨도 안전한 relay 실패 메시지: 각 계층이 정제한 메시지(코드만)만 쓰고, 그 밖의 오류는 내용을 싣지 않는다 */
export function relayFailureMessage(error: unknown): string {
  return error instanceof JobQueueError || error instanceof DbWriteError
    ? error.message
    : '알 수 없는 오류'
}

/**
 * outbox → 큐 relay(jobs 역할에서만 PipelineRelayModule이 등록한다). 주기 폴링이며 LISTEN/NOTIFY는 쓰지 않는다.
 * - 부팅이 끝나면 루프를 시작하고, 배치가 가득 찼으면 쉬지 않고 다음 배치를 돈다(밀린 행 소진). 아니면 intervalMs 뒤에 다시 돈다.
 * - 배치 실패(Redis·DB 장애)는 로그만 남기고 다음 주기에 다시 시도한다. 프로세스는 죽지 않는다.
 * - 종료 시 다음 주기를 취소하고 진행 중인 배치가 끝나기를 기다린다. 큐 연결은 그 뒤 어댑터의 onApplicationShutdown이 닫는다.
 */
@Injectable()
export class PipelineRelayService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #logger = new Logger('PipelineRelay')
  #timer: NodeJS.Timeout | undefined
  #inFlight: Promise<void> | undefined
  #stopped = false

  constructor(
    private readonly repository: PipelineRepository,
    @Inject(JOB_QUEUE) private readonly queue: JobQueuePort,
    @Inject(RELAY_CONFIG) private readonly config: RelayConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.#schedule(0)
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#stopped = true
    clearTimeout(this.#timer)
    await this.#inFlight
    this.#logger.log('outbox relay 중지')
  }

  /** 루프가 돌고 있는지(종료 전이고 시작됨) */
  get running(): boolean {
    return !this.#stopped && (this.#timer !== undefined || this.#inFlight !== undefined)
  }

  /** 한 배치를 발행하고 발행한 행 수를 돌려준다(실패하면 던진다) */
  relayBatch(): Promise<number> {
    return this.repository.relayPendingOutbox(this.config.batchSize, (payload) =>
      this.queue.publish(payload),
    )
  }

  #schedule(delayMs: number): void {
    if (this.#stopped) return
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.#inFlight = this.#tick().then((full) => {
        this.#inFlight = undefined
        this.#schedule(full ? 0 : this.config.intervalMs)
      })
    }, delayMs)
  }

  /** 한 주기. 배치가 가득 찼으면 true. throw하지 않는다 */
  async #tick(): Promise<boolean> {
    try {
      return (await this.relayBatch()) >= this.config.batchSize
    } catch (error) {
      this.#logger.error(
        `outbox relay 실패: ${relayFailureMessage(error)}. 다음 주기에 다시 시도합니다.`,
      )
      return false
    }
  }
}
