import { createHash, randomBytes } from 'node:crypto'
import {
  type ClaimGranted,
  COMPLETE_REJECTION_STATUS,
  type CompleteReceipt,
  type CompleteRejection,
  claimGrantedSchema,
  completeReceiptSchema,
  type HeartbeatResponse,
  type JobKind,
  LEASE_REJECTIONS,
  type LeaseRejectionBody,
  normalizeSummary,
  normalizeTranscript,
  resultDigest,
  type SummarizeJobParams,
  summarizeJobKey,
  summarizeJobParamsSchema,
  summaryModelSchema,
  summaryResultSchema,
  type TranscribeJobParams,
  transcribeJobKey,
  transcribeJobParamsSchema,
  transcriptResultSchema,
  WORKER_TOKEN_PATTERN,
} from '@aitube/job-contracts'
import {
  BadRequestException,
  type BeforeApplicationShutdown,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import type { LeaseConfig, RelayConfig } from '../../common/config/api-config.js'
import { LEASE_CONFIG, RELAY_CONFIG } from '../../common/config/api-config.module.js'
import { DbWriteError } from '../../common/database/db-write.js'
import { JOB_QUEUE, JobQueueError, type JobQueuePort } from './client/job-queue.client.js'
import { type CompleteDecision, decideComplete } from './domain/completion.js'
import {
  type ClaimDecision,
  type Clock,
  decideClaim,
  decideHeartbeat,
  type HeartbeatDecision,
  LEASE_CLOCK,
  WORKER_ID_PATTERN,
} from './domain/lease.js'
import type { CompleteJobBody } from './dto/complete.dto.js'
import type { ClaimJobBody, HeartbeatBody } from './dto/lease.dto.js'
import type { SubmitJobBody, SubmitJobResponse } from './dto/submit-job.dto.js'
import { JobCompletionRepository } from './repository/job-completion.repository.js'
import { PipelineRepository } from './repository/pipeline.repository.js'
import { PipelineSettingsRepository } from './repository/pipeline-settings.repository.js'

/** 워커·lease 토큰: 32바이트 난수의 base64url(43자). 원문은 발급 응답·등록 출력에서 한 번만 내보낸다 */
const newSecretToken = () => randomBytes(32).toString('base64url')
/** 저장·비교용 SHA-256(hex). DB에는 이 값만 둔다 */
const sha256Hex = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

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

/** 워커 등록·폐기 입력 오류(출력해도 안전한 메시지만) */
export class WorkerRegistrationError extends Error {}

/**
 * 워커 등록·폐기(CLI)와 내부 API 토큰 인증(WorkerAuthGuard). 토큰 원문은 저장·로그하지 않고 SHA-256만 저장·비교한다.
 */
@Injectable()
export class PipelineWorkerService {
  constructor(
    private readonly repository: PipelineRepository,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  /** 토큰의 워커 ID. 미등록·폐기면 null */
  getWorkerId(token: string): Promise<string | null> {
    return this.repository.findEnabledWorkerId(sha256Hex(token))
  }

  /** 워커를 등록하고 새 토큰 원문을 돌려준다(호출자가 한 번만 출력). 같은 ID가 있으면(폐기 포함) 거절 */
  async registerWorker(workerId: string): Promise<string> {
    assertWorkerId(workerId)
    const token = newSecretToken()
    // 발급 형식은 가드·워커 설정이 받는 계약 형식과 같아야 한다(어긋나면 등록하지 않는다, 토큰 값은 싣지 않음)
    if (!WORKER_TOKEN_PATTERN.test(token)) {
      throw new Error('발급한 워커 토큰이 계약 형식(WORKER_TOKEN_PATTERN)과 다릅니다.')
    }
    if (!(await this.repository.insertWorker(workerId, sha256Hex(token)))) {
      throw new WorkerRegistrationError(
        `이미 등록된 워커 ID입니다(폐기된 ID 포함): ${workerId}. 다른 ID를 쓰세요.`,
      )
    }
    return token
  }

  /** 활성 워커를 폐기한다. 그 뒤 이 워커의 내부 API 요청은 401이다 */
  async revokeWorker(workerId: string): Promise<void> {
    assertWorkerId(workerId)
    if (!(await this.repository.revokeWorker(workerId, this.clock.now()))) {
      throw new WorkerRegistrationError(`등록되지 않았거나 이미 폐기된 워커입니다: ${workerId}`)
    }
  }
}

function assertWorkerId(workerId: string): void {
  if (!WORKER_ID_PATTERN.test(workerId)) {
    throw new WorkerRegistrationError(
      '워커 ID는 소문자·숫자로 시작하고 소문자·숫자·하이픈으로 된 63자 이하여야 합니다.',
    )
  }
}

type ClaimRejection = Exclude<ClaimDecision, { outcome: 'granted' }>
type HeartbeatRejection = Exclude<HeartbeatDecision, { outcome: 'extended' }>

/** 거절 사유 → HTTP 예외(본문은 계약의 거절 형태: 사유와 423의 retryAt만) */
function leaseRejection(body: LeaseRejectionBody): HttpException {
  switch (body.reason) {
    case 'not-found':
      return new NotFoundException(body)
    case 'lease-active':
      return new HttpException(body, HttpStatus.LOCKED)
    default:
      return new ConflictException(body)
  }
}

/**
 * 워커 claim·heartbeat(ROLE=api 내부 API). 판정은 잡 행을 FOR UPDATE로 잠근 뒤 주입된 서버 시계 값 하나로 한다.
 * 거절의 세부 원인(세대·epoch·토큰·소유자·만료)은 서버 로그에만 남기고 응답에는 사유만 준다. 토큰 원문은 로그에 없다.
 */
@Injectable()
export class PipelineLeaseService {
  readonly #logger = new Logger('PipelineLease')

  constructor(
    private readonly repository: PipelineRepository,
    @Inject(LEASE_CONFIG) private readonly config: LeaseConfig,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * 실행 권한(lease)을 받는다. 200이면 state=RUNNING, lease_epoch·attempt가 1씩 오르고 새 토큰을 한 번만 준다.
   * 409 superseded(세대 불일치·종료), 423 lease-active(다른 lease 유효, retryAt), 404(잡 없음)는 아무것도 쓰지 않는다.
   */
  async claimJob(workerId: string, jobKey: string, body: ClaimJobBody): Promise<ClaimGranted> {
    const leaseToken = newSecretToken()
    const result = await this.repository.claimJob<ClaimRejection>(jobKey, (job) => {
      const now = this.clock.now()
      const decision = decideClaim(job, body.generation, now, {
        ttlMs: this.config.ttlMs,
        deadlineMs: job === null ? 0 : this.config.deadlineMs[job.kind],
      })
      if (decision.outcome !== 'granted') return { reject: decision }
      return {
        write: {
          leaseTokenHash: sha256Hex(leaseToken),
          leaseOwner: workerId,
          claimedAt: now,
          leaseExpiresAt: decision.leaseExpiresAt,
          deadlineAt: decision.deadlineAt,
        },
      }
    })
    if ('reject' in result) {
      const decision = result.reject
      const detail =
        decision.outcome === 'superseded'
          ? ` ${decision.detail}`
          : decision.outcome === 'lease-active'
            ? ` retryAt=${decision.retryAt.toISOString()}`
            : ''
      this.#logger.log(`claim 거절(${decision.outcome}): job=${jobKey} worker=${workerId}${detail}`)
      throw leaseRejection(
        decision.outcome === 'lease-active'
          ? { reason: LEASE_REJECTIONS.leaseActive, retryAt: decision.retryAt.toISOString() }
          : { reason: decision.outcome },
      )
    }
    const { claimed } = result
    this.#logger.log(
      `claim 승인: job=${jobKey} worker=${workerId} epoch=${claimed.leaseEpoch} attempt=${claimed.attempt}`,
    )
    return claimGrantedSchema.parse({
      jobKey: claimed.jobKey,
      generation: claimed.generation,
      leaseEpoch: claimed.leaseEpoch,
      leaseToken,
      leaseExpiresAt: claimed.leaseExpiresAt.toISOString(),
      deadlineAt: claimed.deadlineAt.toISOString(),
      kind: claimed.kind,
      videoId: claimed.videoId,
      params: claimed.params,
    })
  }

  /**
   * lease를 연장한다(heartbeat). 세대·epoch·토큰 해시·소유자(인증된 워커)·lease 만료·절대 기한을 모두 확인하고
   * 통과하면 만료를 MIN(now + TTL, 절대 기한)으로 늘린다. 하나라도 틀리면 409 lease-lost(워커는 실행을 멈춘다).
   */
  async extendJobLease(
    workerId: string,
    jobKey: string,
    body: HeartbeatBody,
  ): Promise<HeartbeatResponse> {
    const claim = {
      generation: body.generation,
      leaseEpoch: body.leaseEpoch,
      leaseTokenHash: sha256Hex(body.leaseToken),
      workerId,
    }
    const result = await this.repository.extendLease<HeartbeatRejection>(jobKey, (job) => {
      const now = this.clock.now()
      const decision = decideHeartbeat(job, claim, now, this.config.ttlMs)
      if (decision.outcome !== 'extended') return { reject: decision }
      return {
        write: {
          leaseExpiresAt: decision.leaseExpiresAt,
          deadlineAt: decision.deadlineAt,
          at: now,
        },
      }
    })
    if ('reject' in result) {
      const decision = result.reject
      const detail = decision.outcome === 'lease-lost' ? ` 불일치=${decision.failed.join(',')}` : ''
      this.#logger.warn(
        `heartbeat 거절(${decision.outcome}): job=${jobKey} worker=${workerId} epoch=${body.leaseEpoch}${detail}`,
      )
      throw leaseRejection({ reason: decision.outcome })
    }
    return {
      leaseExpiresAt: result.extended.leaseExpiresAt.toISOString(),
      deadlineAt: result.extended.deadlineAt.toISOString(),
    }
  }
}

type CompletionRejection =
  | Exclude<CompleteDecision, { outcome: 'accepted' | 'replay' }>
  | { outcome: 'invalid-result'; issues: string }
  | { outcome: 'invalid-settings' }

/** 결과 계약 파싱 오류(zod는 api의 직접 의존성이 아니라 계약 스키마에서 타입을 얻는다) */
type ResultParseError =
  | NonNullable<ReturnType<typeof transcriptResultSchema.safeParse>['error']>
  | NonNullable<ReturnType<typeof summaryResultSchema.safeParse>['error']>

/** 결과 계약 위반 위치(경로·코드만, 값 없음). 서버 로그용 */
const issueSummary = (error: ResultParseError) =>
  error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join('.') || '(루트)'}:${issue.code}`)
    .join(',')

/** 계약 사유의 거절 응답(본문은 사유만) */
const completeRejectionError = (reason: CompleteRejection) =>
  new HttpException({ reason }, COMPLETE_REJECTION_STATUS[reason])

/** complete 거절의 서버 로그용 세부 원인(응답에는 넣지 않는다) */
function rejectionDetail(decision: CompletionRejection): string {
  switch (decision.outcome) {
    case 'lease-lost':
      return ` 불일치=${decision.failed.join(',')}`
    case 'invalid-result':
      return ` 위반=${decision.issues}`
    default:
      return ''
  }
}

function completionError(decision: CompletionRejection): HttpException {
  switch (decision.outcome) {
    case 'invalid-result':
      return new BadRequestException('결과가 잡 종류의 결과 계약과 다릅니다.')
    case 'invalid-settings':
      return new InternalServerErrorException()
    default:
      return completeRejectionError(decision.outcome)
  }
}

/**
 * 워커 complete(ROLE=api 내부 API). 결과 리비전·영수증·잡 COMPLETED·후속 summarize 잡·outbox를 한 트랜잭션에서 쓴다.
 * - digest 재계산(422)과 결과 계약 파싱은 잠그기 전에 한다(16MB 본문의 CPU 작업이 행 잠금을 오래 잡지 않게).
 * - 판정은 잡 행을 FOR UPDATE로 잠근 뒤 주입된 서버 시계 값 하나로 한다(lease 판정과 같은 규칙).
 * - 로그에는 jobKey·workerId·epoch·사유만 남긴다. 토큰 원문·결과 본문은 남기지 않는다.
 */
@Injectable()
export class PipelineCompletionService {
  readonly #logger = new Logger('PipelineCompletion')

  constructor(
    private readonly repository: JobCompletionRepository,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * 잡을 완료한다. 200 영수증(재전송이면 기존 영수증), 409 lease-lost·digest-mismatch, 422 digest-invalid, 400 결과 계약 위반,
   * 404 not-found. 거절은 아무것도 쓰지 않는다.
   */
  async completeJob(
    workerId: string,
    jobKey: string,
    body: CompleteJobBody,
  ): Promise<CompleteReceipt> {
    const context = `job=${jobKey} worker=${workerId} epoch=${body.leaseEpoch}`
    if (resultDigest(body.result) !== body.digest) {
      this.#logger.warn(`complete 거절(digest-invalid): ${context}`)
      throw completeRejectionError('digest-invalid')
    }
    const parsedTranscript = transcriptResultSchema.safeParse(body.result)
    const transcript = parsedTranscript.success ? normalizeTranscript(parsedTranscript.data) : null
    const parsedSummary = summaryResultSchema.safeParse(body.result)
    const summary = parsedSummary.success ? normalizeSummary(parsedSummary.data) : null
    const claim = {
      generation: body.generation,
      leaseEpoch: body.leaseEpoch,
      leaseTokenHash: sha256Hex(body.leaseToken),
      workerId,
      digest: body.digest,
    }
    let completedKind: JobKind | undefined

    const result = await this.repository.completeJob<CompletionRejection>(
      jobKey,
      body.generation,
      ({ job, receipt, summaryModel }) => {
        const now = this.clock.now()
        const decision = decideComplete(job, receipt, claim, now)
        if (decision.outcome === 'replay') return { replay: true }
        if (decision.outcome !== 'accepted') return { reject: decision }
        // accepted면 잡이 있다(파라미터는 제출·후속 잡 생성 때 계약으로 검증해 저장한 값)
        const locked = job as NonNullable<typeof job>
        completedKind = locked.kind
        if (locked.kind === 'summarize') {
          const params = locked.params as SummarizeJobParams
          if (summary === null || parsedSummary.error) {
            return {
              reject: {
                outcome: 'invalid-result',
                issues: parsedSummary.error ? issueSummary(parsedSummary.error) : '',
              },
            }
          }
          if (summary.model !== params.summaryModel) {
            return { reject: { outcome: 'invalid-result', issues: 'model:잡의 요약 모델과 다름' } }
          }
          return {
            write: {
              revision: {
                kind: 'summarize',
                generation: body.generation,
                leaseEpoch: body.leaseEpoch,
                videoId: params.videoId,
                summaryModel: params.summaryModel,
                summary,
                digest: body.digest,
                workerId,
              },
              leaseTokenHash: claim.leaseTokenHash,
              at: now,
              followUp: null,
            },
          }
        }
        const params = locked.params as TranscribeJobParams
        if (transcript === null || parsedTranscript.error) {
          return {
            reject: {
              outcome: 'invalid-result',
              issues: parsedTranscript.error ? issueSummary(parsedTranscript.error) : '',
            },
          }
        }
        if (transcript.model !== params.whisperModel) {
          return { reject: { outcome: 'invalid-result', issues: 'model:잡의 whisper 모델과 다름' } }
        }
        const followUpParams = summarizeJobParamsSchema.safeParse({
          videoId: params.videoId,
          transcriptJobKey: jobKey,
          summaryModel,
        })
        if (!followUpParams.success) return { reject: { outcome: 'invalid-settings' } }
        return {
          write: {
            revision: {
              kind: 'transcribe',
              generation: body.generation,
              leaseEpoch: body.leaseEpoch,
              videoId: params.videoId,
              whisperModel: params.whisperModel,
              language: transcript.language,
              transcript,
              digest: body.digest,
              workerId,
            },
            leaseTokenHash: claim.leaseTokenHash,
            at: now,
            followUp: {
              jobKey: summarizeJobKey({
                videoId: params.videoId,
                whisperModel: params.whisperModel,
                summaryModel,
              }),
              kind: 'summarize',
              videoId: params.videoId,
              params: followUpParams.data,
            },
          },
        }
      },
    )

    if ('reject' in result) {
      const decision = result.reject
      const line = `complete 거절(${decision.outcome}): ${context}${rejectionDetail(decision)}`
      if (decision.outcome === 'invalid-settings') {
        this.#logger.error(`${line} 요약 모델 설정 값이 summarize 파라미터 계약에 맞지 않습니다`)
      } else {
        this.#logger.warn(line)
      }
      throw completionError(decision)
    }
    const { receipt } = result
    const followUpLog =
      completedKind === 'transcribe'
        ? ` 후속 summarize ${result.followUpCreated ? '생성' : '이미 있음'}`
        : ''
    this.#logger.log(
      result.created
        ? `complete 승인: ${context} revision=${receipt.revisionId}${followUpLog}`
        : `complete 재응답(같은 lease·digest): ${context} revision=${receipt.revisionId}`,
    )
    return completeReceiptSchema.parse({
      ...receipt,
      completedAt: receipt.completedAt.toISOString(),
    })
  }
}

/** 설정 변경 입력 오류(출력해도 안전한 메시지만) */
export class PipelineSettingsError extends Error {}

/** pipeline 설정 변경(CLI settings:summary-model). 관리자 화면은 후속 */
@Injectable()
export class PipelineSettingsService {
  constructor(
    private readonly repository: PipelineSettingsRepository,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  /** 요약 모델을 바꾼다. 그 뒤 만들어지는 summarize 잡부터 적용된다(이미 만든 잡은 그대로) */
  async updateSummaryModel(summaryModel: string): Promise<{ previous: string; current: string }> {
    if (!summaryModelSchema.safeParse(summaryModel).success) {
      throw new PipelineSettingsError(
        '요약 모델 이름은 영문·숫자 덩어리를 . _ : / - 하나로 이은 64자 이하여야 합니다(예: gemma4:12b).',
      )
    }
    const previous = await this.repository.updateSummaryModel(summaryModel, this.clock.now())
    if (previous === null) {
      throw new PipelineSettingsError('pipeline 설정 행이 없습니다. db:migrate를 먼저 실행하세요.')
    }
    return { previous, current: summaryModel }
  }
}
