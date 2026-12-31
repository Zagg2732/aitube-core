import { createHash, randomBytes } from 'node:crypto'
import type {
  AdminJobFilter,
  AdminJobRerunResponse,
  AdminJobRetryResponse,
  AdminSummaryResult,
  AdminTranscriptResult,
  AdminVideoResultResponse,
  ApprovedChannelCollectionsResponse,
  ApprovedChannelListResponse,
  ChannelCollectionFailureCode,
  ChannelCollectionReason,
  SubmitJobResponse,
  TranscriptRepetition,
} from '@aitube/contracts'
import {
  ATTEMPTS_EXHAUSTED_FAILURE_KIND,
  type ClaimGranted,
  type ClassificationResult,
  type ClassifyJobInput,
  type ClassifyJobParams,
  COMPLETE_REJECTION_STATUS,
  type CompleteReceipt,
  type CompleteRejection,
  classifyJobKey,
  type DispatchPayload,
  FAIL_REJECTION_STATUS,
  type FailReceipt,
  type FailRejection,
  type HeartbeatResponse,
  jobResultSchemas,
  LEASE_REJECTION_STATUS,
  LEASE_REJECTIONS,
  type LeaseRejectionBody,
  msToSeconds,
  type NormalizedSummary,
  type NormalizedTranscript,
  normalizeSummary,
  normalizeTranscript,
  ORPHAN_EXHAUSTED_FAILURE_KIND,
  resultDigest,
  type SummarizeJobInput,
  type SummarizeJobParams,
  summarizeJobKey,
  summaryModelSchema,
  summaryResultSchema,
  type TranscribeJobParams,
  transcribeJobKey,
  transcriptResultSchema,
} from '@aitube/job-contracts'
import {
  BadRequestException,
  type BeforeApplicationShutdown,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import type { LeaseConfig, ReconcileConfig, RelayConfig } from '../../common/config/api-config.js'
import {
  LEASE_CONFIG,
  RECONCILE_CONFIG,
  RELAY_CONFIG,
} from '../../common/config/api-config.module.js'
import type { DatabaseTransaction } from '../../common/database/database.module.js'
import { DbWriteError } from '../../common/database/db-write.js'
import {
  type CollectedVideo,
  type CollectionStartRejection,
  DiscoveryCollectionReportService,
  DiscoveryCollectionService,
  DiscoveryVideoService,
  type PeriodicRoundResult,
} from '../discovery/discovery.service.js'
import {
  type DispatchJobState,
  JOB_QUEUE,
  JobQueueError,
  type JobQueuePort,
} from './client/job-queue.client.js'
import { COLLECTION_WHISPER_MODEL, countCollectionProgress } from './domain/collection-progress.js'
import { type CompleteDecision, decideComplete } from './domain/completion.js'
import { decideFail, type FailDecision } from './domain/failure.js'
import {
  ADMIN_JOB_FILTER_STATES,
  type PipelineVideoJobs,
  toAdminVideoJobs,
} from './domain/job-list.js'
import {
  type ClaimDecision,
  type Clock,
  decideClaim,
  decideHeartbeat,
  type HeartbeatDecision,
  LEASE_CLOCK,
  WORKER_ID_PATTERN,
} from './domain/lease.js'
import {
  findLatestPeriodicSlot,
  findNextPeriodicSlot,
  listPeriodicSlotsBetween,
  type PeriodicRoundSummary,
  summarizePeriodicRounds,
} from './domain/periodic-collection.js'
import { decideOrphan } from './domain/reconcile.js'
import { findTranscriptRepetition } from './domain/transcript-repetition.js'
import { chooseRevisionGeneration } from './domain/video-result.js'
import type { CompleteJobBody } from './dto/complete.dto.js'
import type { FailJobBody } from './dto/fail.dto.js'
import type { ClaimJobBody, HeartbeatBody } from './dto/lease.dto.js'
import type { SubmitJobBody } from './dto/submit-job.dto.js'
import type { VideoResultQuery } from './dto/video-result.dto.js'
import {
  type CollectedJobCounts,
  CollectionJobRepository,
} from './repository/collection-job.repository.js'
import {
  DailyReportRepository,
  type ProcessingSummary,
} from './repository/daily-report.repository.js'
import {
  type CompletionDecision,
  JobCompletionRepository,
} from './repository/job-completion.repository.js'
import { JobListRepository } from './repository/job-list.repository.js'
import {
  LatestSummaryRepository,
  type LatestSummaryRow,
  type VideoCondition,
} from './repository/latest-summary.repository.js'
import {
  type FailedJobSummary,
  type LockedJob,
  PipelineRepository,
} from './repository/pipeline.repository.js'
import { PipelineSettingsRepository } from './repository/pipeline-settings.repository.js'
import {
  SearchSourceRepository,
  type SearchSourceRow,
} from './repository/search-source.repository.js'
import {
  SummarizedVideoClassificationRepository,
  type SummarizedVideoClassificationRow,
  type SummarizedVideoPosition,
} from './repository/summarized-video-classification.repository.js'
import type { PipelineJobKind } from './schema/pipeline.schema.js'

type ClaimRejection = Exclude<ClaimDecision, { outcome: 'granted' }>
type HeartbeatRejection = Exclude<HeartbeatDecision, { outcome: 'extended' }>
type FailRejectionDecision = Exclude<FailDecision, { outcome: 'accepted' | 'replay' }>

type CompletionRejection =
  | Exclude<CompleteDecision, { outcome: 'accepted' | 'replay' }>
  | { outcome: 'invalid-result'; issues: string }

type CompletionStep = CompletionDecision<CompletionRejection>

/** 영상의 대표 요약: 정규화한 요약 전체·리비전 저장 시각과 수집 영상 정보(수집하지 않은 영상이면 null) */
export type LatestVideoSummary = LatestSummaryRow & { video: CollectedVideo | null }

export type SummarizedVideoClassification = SummarizedVideoClassificationRow & {
  video: CollectedVideo | null
}
export type { SummarizedVideoPosition } from './repository/summarized-video-classification.repository.js'

/** 검색 색인 원천: 원천 리비전 본문과 수집 영상 제목(수집하지 않은 영상이면 빈 문자열) */
export type SearchSource = SearchSourceRow & { title: string }

/** 영상별 원천 리비전 ID 서브쿼리(search가 색인 기록과 대조한다) */
export type SearchSourceRevisions = ReturnType<SearchSourceRepository['buildSearchSources']>

/** 일일 요약(ops)이 받는 회차 판정·처리 집계(PipelineDailyReportService) */
export type { PeriodicRoundSummary, ProcessingSummary }

/** 결과 계약 파싱 오류(zod는 api의 직접 의존성이 아니라 계약 스키마에서 타입을 얻는다) */
type ResultParseError =
  | NonNullable<ReturnType<typeof transcriptResultSchema.safeParse>['error']>
  | NonNullable<ReturnType<typeof summaryResultSchema.safeParse>['error']>
  | NonNullable<ReturnType<typeof jobResultSchemas.classify.safeParse>['error']>

/** 잠그기 전에 잡 종류의 결과 계약으로 파싱·정규화한 결과(실패면 위반 위치만) */
type ParsedResult =
  | { transcript: NormalizedTranscript }
  | { summary: NormalizedSummary }
  | { classification: ClassificationResult }
  | { issues: string }

/** 정기 수집 한 회차의 결과 수. isStoppedByQuota면 할당량 초과로 남은 채널을 건너뜀에 세고 멈췄다 */
interface PeriodicRoundCount {
  collected: number
  failed: number
  skipped: number
  createdJobs: number
  requeuedJobs: number
  quotaUnits: number
  isStoppedByQuota: boolean
}

/** 리비전·영수증에 쓰는 complete 요청 값(토큰은 해시, 시각은 판정에 쓴 서버 시계 값) */
interface CompletionInput {
  generation: number
  leaseEpoch: number
  digest: string
  workerId: string
  leaseTokenHash: string
  at: Date
}

/** 워커·lease 토큰 원문의 난수 바이트 수(base64url 43자) */
const SECRET_TOKEN_BYTES = 32

/** 서버 로그에 남기는 결과 계약 위반 위치 수 */
const MAX_LOGGED_ISSUES = 5

/** summarize 잡의 job_key 접두사(summarizeJobKey). jobs_params_check가 접두사와 잡 종류를 맞춰 둔다 */
const SUMMARIZE_JOB_KEY_PREFIX = 'summarize-'
const CLASSIFY_JOB_KEY_PREFIX = 'classify-'

/** 승인 채널 수집 실행기 주기(ROLE=jobs): 수집 예약 실행과 승인 취소된 채널의 대기 잡 취소를 이 간격으로 본다 */
const COLLECTION_INTERVAL_MS = 30_000

/** 정기 수집 확인이 DB 장애로 실패했을 때 다시 확인할 때까지의 대기 */
const PERIODIC_RETRY_MS = 60_000
const MS_PER_SECOND = 1000

@Injectable()
export class PipelineService {
  constructor(
    private readonly repository: PipelineRepository,
    private readonly videos: DiscoveryVideoService,
  ) {}

  /**
   * 전사 잡을 제출한다. 같은 영상·모델은 같은 job_key라 한 번만 만든다.
   * 잡과 outbox 행은 한 트랜잭션에서 쓴다(큐 발행은 relay가 커밋 뒤에 한다).
   */
  async submitJob(body: SubmitJobBody): Promise<SubmitJobResponse> {
    const params: TranscribeJobParams = { videoId: body.videoId, whisperModel: body.whisperModel }
    const jobKey = transcribeJobKey(params)
    const created = await this.repository.insertQueuedJob({
      jobKey,
      kind: 'transcribe',
      videoId: params.videoId,
      params,
    })
    return { jobKey, created }
  }

  /**
   * 승인 채널 목록(GET admin/discovery/channels/approved, 최신 승인순): discovery의 승인 채널(사본·현재 값·수집 예약 상태)에
   * 채널에서 수집한 영상의 잡 집계(관리자 잡 목록과 같은 대표 잡 기준)를 붙인다. 응답 필드는 하나씩 옮긴다
   */
  async getApprovedChannelList(): Promise<ApprovedChannelListResponse> {
    const channels = await this.videos.listApprovedChannels()
    const states = await this.repository.listVideoJobStates(
      channels.flatMap((channel) => channel.collectedVideoIds),
    )
    return {
      items: channels.map((channel) => ({
        channelId: channel.channelId,
        approvedAt: channel.approvedAt,
        approvedBy: channel.approvedBy,
        snapshot: channel.snapshot,
        current: channel.current,
        collection: channel.collection,
        progress: countCollectionProgress(channel.collectedVideoIds, states),
      })),
    }
  }

  /**
   * 관리자 영상 결과 상세: 목록과 같은 대표 전사·요약 잡의 리비전(세대를 주지 않으면 최신)과 세대 목록.
   * 404 = 전사 잡 없음 또는 요청한 세대의 리비전 없음. 리비전은 불변이라 잠그지 않는다
   */
  async getVideoResult(
    videoId: string,
    query: VideoResultQuery,
  ): Promise<AdminVideoResultResponse> {
    const jobKeys = await this.repository.findVideoJobKeys(videoId)
    if (jobKeys === null) throw new NotFoundException('전사 잡이 없는 영상입니다.')
    const [title, transcript, summary] = await Promise.all([
      this.videos.findVideoTitle(videoId),
      this.#findTranscriptResult(jobKeys.transcribe, query.transcriptGeneration),
      this.#findSummaryResult(jobKeys.summarize, query.summaryGeneration),
    ])
    return { videoId, title, transcript, summary }
  }

  async #findTranscriptResult(
    jobKey: string,
    requested: number | undefined,
  ): Promise<AdminTranscriptResult | null> {
    const generations = await this.repository.listTranscriptGenerations(jobKey)
    const choice = chooseRevisionGeneration(generations, requested)
    if (choice.outcome === 'none') return null
    if (choice.outcome === 'missing') {
      throw new NotFoundException('요청한 전사 세대의 결과가 없습니다.')
    }
    const revision = await this.repository.loadTranscriptRevision(jobKey, choice.generation)
    return { ...revision, generations }
  }

  /** 요약 잡이 없으면 리비전이 없는 것과 같다(세대를 요청했으면 404) */
  async #findSummaryResult(
    jobKey: string | null,
    requested: number | undefined,
  ): Promise<AdminSummaryResult | null> {
    const generations = jobKey === null ? [] : await this.repository.listSummaryGenerations(jobKey)
    const choice = chooseRevisionGeneration(generations, requested)
    if (choice.outcome === 'none') return null
    if (choice.outcome === 'missing') {
      throw new NotFoundException('요청한 요약 세대의 결과가 없습니다.')
    }
    // selected면 리비전이 있으므로 요약 잡도 있다
    const revision = await this.repository.loadSummaryRevision(jobKey as string, choice.generation)
    return { ...revision, generations }
  }
}

/**
 * 영상별 대표 요약 읽기(공개 카탈로그가 PipelineSummaryModule로 받는다). 대표 요약은 관리자 화면과 같은 대표 요약 잡의
 * 최신 세대 리비전이고, 공개 피드는 현재 승인된 채널의 영상만 보이므로 discovery의 승인 채널 조건을 같은 SQL에 건다
 * (채널을 모르는 영상은 빠진다. 데이터는 남는다). 영상 정보를 붙이고, 공개 응답 필드 선택(화이트리스트)은 받는 쪽이 한다
 */
@Injectable()
export class PipelineSummaryService {
  constructor(
    private readonly repository: LatestSummaryRepository,
    private readonly videos: DiscoveryVideoService,
    private readonly classifications: SummarizedVideoClassificationRepository,
  ) {}

  /** 정렬·쪽 나누기 전의 공개 피드 후보 서브쿼리 */
  buildPublicFeedCandidates() {
    return this.repository.buildPublicFeedCandidates(
      this.#buildApprovedChannelCondition(),
      (videoId) => this.videos.buildVideoPublishedAtExpression(videoId),
    )
  }

  findCollectedVideos(videoIds: readonly string[]): Promise<Map<string, CollectedVideo>> {
    return this.videos.findCollectedVideos(videoIds)
  }

  /** 승인 채널 수집 시점 통계 서브쿼리(catalog가 정기 갱신 통계와 합친다) */
  buildCollectedVideoStats() {
    return this.videos.buildCollectedVideoStats()
  }

  /** 현재 승인 채널 영상의 대표 요약. 요약 잡·요약 리비전이 없거나 현재 승인 채널의 영상이 아니면 null */
  async findLatestSummary(videoId: string): Promise<LatestVideoSummary | null> {
    const [summary, videos] = await Promise.all([
      this.repository.findLatestSummary(videoId, this.#buildApprovedChannelCondition()),
      this.videos.findCollectedVideos([videoId]),
    ])
    return summary === null ? null : { ...summary, video: videos.get(videoId) ?? null }
  }

  listLatestSummaryVideoIds(transaction: DatabaseTransaction): Promise<string[]> {
    return this.repository.listLatestSummaryVideoIds(
      transaction,
      this.#buildApprovedChannelCondition(),
    )
  }

  /** 관리자 분류 목록은 승인 여부와 관계없이 모든 요약 리비전을 대상으로 한다. */
  async listSummarizedVideoClassifications(
    after: SummarizedVideoPosition | null,
    limit: number,
  ): Promise<SummarizedVideoClassification[]> {
    const rows = await this.classifications.listSummarizedVideoClassifications(after, limit)
    if (rows.length === 0) return []
    const videos = await this.videos.findCollectedVideos(rows.map((row) => row.videoId))
    return rows.map((row) => ({ ...row, video: videos.get(row.videoId) ?? null }))
  }

  async findSummarizedVideoClassification(
    videoId: string,
  ): Promise<SummarizedVideoClassification | null> {
    const row = await this.classifications.findSummarizedVideoClassification(videoId)
    if (row === null) return null
    const videos = await this.videos.findCollectedVideos([videoId])
    return { ...row, video: videos.get(videoId) ?? null }
  }

  #buildApprovedChannelCondition(): VideoCondition {
    return (videoId) => this.videos.buildApprovedChannelVideoCondition(videoId)
  }
}

/**
 * 일일 요약(ops)의 pipeline 몫(읽기만): 정기 수집 회차 판정(예정 시각 규칙·중단 기한이 pipeline 도메인, 행은 discovery)과 처리 집계
 */
@Injectable()
export class PipelineDailyReportService {
  constructor(
    private readonly collections: DiscoveryCollectionReportService,
    private readonly repository: DailyReportRepository,
  ) {}

  /** 구간 [start, end) 안이고 asOf 이하인 예정 시각마다 회차 판정과 새 영상 수 */
  async summarizePeriodicRounds(
    start: Date,
    end: Date,
    asOf: Date,
  ): Promise<PeriodicRoundSummary[]> {
    const rounds = await this.collections.listPeriodicRounds(start, end)
    return summarizePeriodicRounds(rounds, start, end, asOf)
  }

  summarizeProcessing(start: Date, end: Date): Promise<ProcessingSummary> {
    return this.repository.summarizeProcessing(start, end)
  }
}

/**
 * 관리자 잡 목록(GET /admin/pipeline/jobs)의 pipeline 몫. 조회수·좋아요 정렬에 catalog 통계가 필요해 catalog가 목록을 조립한다
 * (pipeline은 catalog를 import하지 않는다, B-3): 필터를 건 후보 서브쿼리를 주고, catalog가 고른 한 쪽의 영상 행을 만든다
 */
@Injectable()
export class PipelineJobListService {
  constructor(
    private readonly repository: JobListRepository,
    private readonly videos: DiscoveryVideoService,
  ) {}

  /** 필터를 적용한 목록 후보 서브쿼리(videoId·최종 처리 시각·게시 시각). 정렬·쪽 나누기·개수는 받는 쪽이 한다 */
  buildJobListCandidates(filter: AdminJobFilter) {
    return this.repository.buildJobListCandidates(ADMIN_JOB_FILTER_STATES[filter], (videoId) =>
      this.videos.buildVideoPublishedAtExpression(videoId),
    )
  }

  /** 영상별 목록 행(대표 잡·전사 반복·수집 영상 정보). 키는 videoId, 전사 잡이 없는 영상은 빠진다 */
  async listVideoJobs(videoIds: readonly string[]): Promise<Map<string, PipelineVideoJobs>> {
    const [rows, videos] = await Promise.all([
      this.repository.listVideoJobs(videoIds),
      this.videos.findCollectedVideos(videoIds),
    ])
    return new Map(
      rows.map((row) => [row.videoId, toAdminVideoJobs(row, videos.get(row.videoId) ?? null)]),
    )
  }
}

/**
 * 검색 색인(search 기능이 PipelineSearchSourceModule로 받는다)의 원천 읽기. 공개 범위 필터는 검색 조회 시점에 하므로
 * 승인 채널 조건을 걸지 않는다(재승인하면 색인을 다시 만들지 않고 바로 보인다). 제목은 discovery 수집 정보에서 붙인다
 */
@Injectable()
export class PipelineSearchSourceService {
  constructor(
    private readonly repository: SearchSourceRepository,
    private readonly videos: DiscoveryVideoService,
  ) {}

  buildSearchSources(): SearchSourceRevisions {
    return this.repository.buildSearchSources()
  }

  /** 영상의 현재 원천. 요약 리비전이 없으면 null */
  async findSearchSource(videoId: string): Promise<SearchSource | null> {
    const [source, videos] = await Promise.all([
      this.repository.findSearchSource(videoId),
      this.videos.findCollectedVideos([videoId]),
    ])
    return source === null ? null : { ...source, title: videos.get(videoId)?.title ?? '' }
  }
}

/** 로그에 남겨도 안전한 relay 실패 메시지: 각 계층이 정제한 메시지(코드만)만 쓰고, 그 밖의 오류는 내용을 싣지 않는다 */
export function formatRelayFailure(error: unknown): string {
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
      this.#inFlight = this.#relayOnce().then((isFull) => {
        this.#inFlight = undefined
        this.#schedule(isFull ? 0 : this.config.intervalMs)
      })
    }, delayMs)
  }

  /** 한 주기. 배치가 가득 찼으면 true. throw하지 않는다 */
  async #relayOnce(): Promise<boolean> {
    try {
      return (await this.relayBatch()) >= this.config.batchSize
    } catch (error) {
      this.#logger.error(
        `outbox relay 실패: ${formatRelayFailure(error)}. 다음 주기에 다시 시도합니다.`,
      )
      return false
    }
  }
}

/** reconciler 한 주기의 결과 수 */
interface ReconcileCount {
  requeued: number
  failed: number
}

/**
 * 고아 잡 reconciler(jobs 역할에서만 PipelineRelayModule이 등록한다). 수명주기는 relay와 같다: 부팅이 끝나면 루프를 시작하고,
 * 종료 시 다음 주기를 취소하고 진행 중인 주기가 끝나기를 기다린다. 주기 실패(DB·Redis 장애)는 로그만 남기고 다음 주기에 다시 한다.
 * 한 주기: DB 후보(domain/reconcile.ts 머리말) → 후보마다 그 세대의 BullMQ 상태 조회 → 고아면 조건부 UPDATE로 새 세대 QUEUED + outbox
 * (발행은 relay가 한다), 세대 상한이면 FAILED(orphan-exhausted). Redis 조회가 실패하면 그 주기의 나머지를 건너뛴다(복구하지 않음).
 */
@Injectable()
export class PipelineReconcilerService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  readonly #logger = new Logger('PipelineReconciler')
  #timer: NodeJS.Timeout | undefined
  #inFlight: Promise<void> | undefined
  #stopped = false

  constructor(
    private readonly repository: PipelineRepository,
    @Inject(JOB_QUEUE) private readonly queue: JobQueuePort,
    @Inject(RECONCILE_CONFIG) private readonly config: ReconcileConfig,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  onApplicationBootstrap(): void {
    this.#schedule(0)
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#stopped = true
    clearTimeout(this.#timer)
    await this.#inFlight
    this.#logger.log('reconciler 중지')
  }

  /** 루프가 돌고 있는지(종료 전이고 시작됨) */
  get running(): boolean {
    return !this.#stopped && (this.#timer !== undefined || this.#inFlight !== undefined)
  }

  /** 한 주기를 돌고 복구 수를 돌려준다(DB·Redis 실패면 던진다). 복구가 1건 이상이면 요약 1줄을 남긴다 */
  async reconcileOrphanJobs(): Promise<ReconcileCount> {
    const now = this.clock.now()
    const candidates = await this.repository.listOrphanCandidates(
      now,
      new Date(now.getTime() - this.config.staleAfterMs),
    )
    const count: ReconcileCount = { requeued: 0, failed: 0 }
    for (const candidate of candidates) {
      const queueState = await this.queue.findDispatchJobState(candidate)
      const outcome = await this.#recoverOrphan(candidate, queueState)
      if (outcome !== null) count[outcome] += 1
    }
    if (count.requeued + count.failed > 0) {
      this.#logger.log(
        `reconciler 주기: 후보 ${candidates.length}건 중 재발행 ${count.requeued}건, FAILED ${count.failed}건`,
      )
    }
    return count
  }

  /** 후보 하나를 판정해 복구한다. 쓴 결과 종류, 살아 있거나 그사이 바뀌어 쓰지 않았으면 null */
  async #recoverOrphan(
    candidate: DispatchPayload,
    queueState: DispatchJobState | null,
  ): Promise<keyof ReconcileCount | null> {
    const decision = decideOrphan(candidate.generation, queueState)
    if (decision.outcome === 'live') return null
    const context = `job=${candidate.jobKey} BullMQ=${queueState ?? '없음'}`
    const at = this.clock.now()
    if (decision.outcome === 'exhausted') {
      const isFailed = await this.repository.failOrphanJob(candidate, {
        failureKind: ORPHAN_EXHAUSTED_FAILURE_KIND,
        failureStage: null,
        at,
      })
      if (!isFailed) return null
      this.#logger.warn(
        `고아 잡 세대 상한: ${context} 세대 ${candidate.generation} → FAILED(${ORPHAN_EXHAUSTED_FAILURE_KIND})`,
      )
      return 'failed'
    }
    const generation = await this.repository.requeueOrphanJob(candidate, at)
    if (generation === null) return null
    this.#logger.warn(`고아 잡 복구: ${context} 세대 ${candidate.generation} → ${generation}`)
    return 'requeued'
  }

  #schedule(delayMs: number): void {
    if (this.#stopped) return
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.#inFlight = this.#reconcileOnce().then(() => {
        this.#inFlight = undefined
        this.#schedule(this.config.intervalMs)
      })
    }, delayMs)
  }

  /** 한 주기. throw하지 않는다 */
  async #reconcileOnce(): Promise<void> {
    try {
      await this.reconcileOrphanJobs()
    } catch (error) {
      this.#logger.error(
        `reconciler 주기 건너뜀: ${formatRelayFailure(error)}. 다음 주기에 다시 시도합니다.`,
      )
    }
  }
}

/**
 * 채널 수집 기능 1번의 결과. collected·failed는 수집 실행(collectionId)이 남고, 그 밖은 시작하지 않았다:
 * channel_missing = 후보에 없는 채널, not_approved = 최신 판정이 승인 아님, busy = 같은 채널 수집이 진행 중
 */
export type ChannelCollectionOutcome =
  | {
      status: 'collected'
      collectionId: number
      videoCount: number
      jobs: CollectedJobCounts
      quotaUnits: number
    }
  | { status: 'failed'; collectionId: number; code: ChannelCollectionFailureCode }
  | { status: CollectionStartRejection }

/**
 * 채널 수집 기능: 채널 ID와 수집 사유(승인 예약·수동·정기)를 받아 승인 상태 확인 → 업로드 목록 조회·선별 → 저장 → 전사 잡 생성 →
 * 결과 기록을 한 번에 한다. 승인 5분 예약(PipelineCollectionSchedulerService), 정기 수집(PipelinePeriodicCollectionService),
 * 관리자 수동 수집이 같은 메서드를 부른다.
 * 같은 채널은 동시에 하나만 수집한다(시작 때 discovery가 채널 행을 잠그고 running을 확인, 부분 UNIQUE). 잡은 outbox 행만 쓴다(발행은 relay).
 * 실패는 discovery가 코드만 기록하고 결과로 돌려준다(기록 자체가 실패하면 던진다).
 */
@Injectable()
export class PipelineChannelCollectionService {
  readonly #logger = new Logger('ChannelCollection')

  constructor(
    private readonly repository: CollectionJobRepository,
    private readonly collections: DiscoveryCollectionService,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
    private readonly videos: DiscoveryVideoService,
  ) {}

  /** 현재 승인 채널 ID(채널 ID 순) */
  listApprovedChannelIds(): Promise<string[]> {
    return this.videos.listApprovedChannelIds()
  }

  async collectApprovedChannels(): Promise<ApprovedChannelCollectionsResponse> {
    const channelIds = await this.videos.listApprovedChannelIds()
    const items: ApprovedChannelCollectionsResponse['items'] = []
    for (const channelId of channelIds) {
      const outcome = await this.collectChannel(channelId, 'manual')
      if (outcome.status === 'failed') {
        items.push({ channelId, status: outcome.status, videoCount: 0, code: outcome.code })
        continue
      }
      items.push({
        channelId,
        status: outcome.status,
        videoCount: outcome.status === 'collected' ? outcome.videoCount : 0,
      })
    }
    return { items }
  }

  /** roundId: 정기 수집(reason scheduled)이면 그 회차 ID, 아니면 null */
  async collectChannel(
    channelId: string,
    reason: ChannelCollectionReason,
    roundId: number | null = null,
  ): Promise<ChannelCollectionOutcome> {
    const start = await this.collections.startCollection(
      channelId,
      reason,
      roundId,
      this.clock.now(),
    )
    if ('rejected' in start) return { status: start.rejected }
    const collection = start.started
    const context = `채널 수집 ${collection.id}(${reason}) 채널 ${channelId}`
    try {
      const at = this.clock.now()
      const result = await this.collections.collectChannelVideos(collection, at)
      const jobs = await this.repository.insertCollectedJobs(
        result.videoIds,
        COLLECTION_WHISPER_MODEL,
        at,
      )
      await this.collections.completeCollection(collection, result, jobs.created, this.clock.now())
      this.#logger.log(
        `${context}: 영상 ${result.videoIds.length}편, 잡 생성 ${jobs.created}·재대기 ${jobs.requeued}·건너뜀 ${jobs.skipped}, 쿼터 ${result.quotaUnits}, 재시도 ${result.retryCount}`,
      )
      return {
        status: 'collected',
        collectionId: collection.id,
        videoCount: result.videoIds.length,
        jobs,
        quotaUnits: result.quotaUnits,
      }
    } catch (error) {
      const code = await this.collections.failCollection(collection, error, this.clock.now())
      this.#logger.warn(`${context} 실패(${code})`)
      return { status: 'failed', collectionId: collection.id, code }
    }
  }
}

/** 예약 실행기 한 주기의 결과 수 */
interface CollectionCycleCount {
  collected: number
  failed: number
  skipped: number
  interrupted: number
  cancelledJobs: number
}

/**
 * 승인 5분 예약 실행기(jobs 역할에서만 PipelineCollectionSchedulerModule이 등록한다). 수명주기는 relay·reconciler와 같다.
 * 채널 수집 자체는 하지 않고 시각이 된 예약으로 채널 수집 기능(PipelineChannelCollectionService)을 부르기만 한다. 한 주기(COLLECTION_INTERVAL_MS):
 * 1. 오래 끝나지 않은 수집(프로세스 종료)을 interrupted 실패로 끝낸다(채널 수집이 다시 시작될 수 있게).
 * 2. 실행 시각이 지난 예약을 하나씩 집어(discovery가 한 번만 집히게 잠근다) 채널 수집을 부르고, 시작한 수집을 예약에 잇는다.
 *    시작하지 않았으면(승인 아님·같은 채널 수집 중) 예약은 건너뜀이다.
 * 3. 승인이 취소된 수집마다 그 채널 수집 영상의 대기(QUEUED) 잡을 CANCELLED로 바꾸고(그사이 재승인됐으면 바꾸지 않고) 처리를 기록한다.
 *    판정 저장(ROLE=api)은 pipeline을 부르지 않고 수집 실행에 취소 표시만 하므로(discovery → pipeline 의존 없음) 취소는 이 주기 안에 반영된다.
 * 주기 실패(DB 장애)는 로그만 남기고 다음 주기에 다시 한다.
 */
@Injectable()
export class PipelineCollectionSchedulerService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  readonly #logger = new Logger('CollectionScheduler')
  #timer: NodeJS.Timeout | undefined
  #inFlight: Promise<void> | undefined
  #stopped = false

  constructor(
    private readonly channelCollection: PipelineChannelCollectionService,
    private readonly repository: CollectionJobRepository,
    private readonly collections: DiscoveryCollectionService,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  onApplicationBootstrap(): void {
    this.#schedule(0)
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#stopped = true
    clearTimeout(this.#timer)
    await this.#inFlight
    this.#logger.log('예약 실행기 중지')
  }

  /** 루프가 돌고 있는지(종료 전이고 시작됨) */
  get running(): boolean {
    return !this.#stopped && (this.#timer !== undefined || this.#inFlight !== undefined)
  }

  /** 한 주기를 돈다(DB 실패면 던진다). 한 건이라도 처리했으면 요약 1줄을 남긴다 */
  async runCollectionCycle(): Promise<CollectionCycleCount> {
    const count: CollectionCycleCount = {
      collected: 0,
      failed: 0,
      skipped: 0,
      interrupted: await this.collections.failStaleCollections(this.clock.now()),
      cancelledJobs: 0,
    }
    for (;;) {
      const schedule = await this.collections.fireDueSchedule(this.clock.now())
      if (schedule === null) break
      const outcome = await this.channelCollection.collectChannel(
        schedule.channelId,
        'approval_schedule',
      )
      if (outcome.status === 'collected' || outcome.status === 'failed') {
        await this.collections.recordScheduleOutcome(schedule.id, outcome.collectionId)
        count[outcome.status] += 1
      } else {
        await this.collections.recordScheduleOutcome(schedule.id, null)
        count.skipped += 1
      }
    }
    for (const revoked of await this.collections.listRevokedCollections()) {
      const at = this.clock.now()
      if (!revoked.isApprovedAgain) {
        const videoIds = await this.collections.listCollectedVideoIds(revoked.channelId)
        count.cancelledJobs += await this.repository.cancelQueuedJobs(videoIds, at)
      }
      await this.collections.markRevocationHandled(revoked, at)
    }
    if (Object.values(count).some((value) => value > 0)) {
      this.#logger.log(
        `예약 주기: 완료 ${count.collected}건, 실패 ${count.failed}건, 건너뜀 ${count.skipped}건, 중단 처리 ${count.interrupted}건, 취소한 대기 잡 ${count.cancelledJobs}건`,
      )
    }
    return count
  }

  #schedule(delayMs: number): void {
    if (this.#stopped) return
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.#inFlight = this.#runOnce().then(() => {
        this.#inFlight = undefined
        this.#schedule(COLLECTION_INTERVAL_MS)
      })
    }, delayMs)
  }

  /** 한 주기. throw하지 않는다 */
  async #runOnce(): Promise<void> {
    try {
      await this.runCollectionCycle()
    } catch (error) {
      this.#logger.error(
        `예약 주기 건너뜀: ${formatRelayFailure(error)}. 다음 주기에 다시 시도합니다.`,
      )
    }
  }
}

/**
 * 승인 채널 정기 수집 실행기(jobs 역할에서만 PipelineCollectionSchedulerModule이 등록한다). 수명주기는 승인 예약 실행기와 같다.
 * 예정 시각(domain/periodic-collection.ts, Asia/Seoul 하루 6회)마다 한 회차를 돈다. 확인할 때(기동 포함) 승인 채널 목록을 먼저 읽고,
 * 가장 최근에 지난 예정 시각을 discovery에 맡긴다(회차 행을 넣는다: slot_at UNIQUE라 재시작해도 같은 예정 시각은 한 번).
 * 맡았으면 돈다. 여러 회차를 놓쳤어도 가장 최근 하나만 돌고, 그사이 예정 시각은 맡을 때 missed 행으로 남긴다. 끝나면 결과 수를
 * 회차 행에 쓴다. 회차가 다음 예정 시각을 넘겨 끝나면 기다리지 않고 바로 다시 확인한다.
 * 회차를 맡은 뒤 프로세스가 죽으면 그 회차는 claimed로 남고 다시 돌지 않는다(다음 예정 시각에).
 * 한 회차 = 현재 승인 채널마다 채널 수집 기능(reason scheduled)을 차례로 부른다. 채널 실패(반환된 실패나 기록 단계 DB 예외)는
 * 세고 다음 채널로, YouTube 할당량 초과면 회차의 나머지를 멈춘다. 같은 채널 수집 중이면 채널 수집 기능이 busy로 건너뛴다.
 * 맡기 전 확인 실패(DB 장애)는 회차를 쓰지 않고 로그만 남겨 PERIODIC_RETRY_MS 뒤 다시 확인한다.
 */
@Injectable()
export class PipelinePeriodicCollectionService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  readonly #logger = new Logger('PeriodicCollection')
  #timer: NodeJS.Timeout | undefined
  #inFlight: Promise<void> | undefined
  #isStopped = false

  constructor(
    private readonly channelCollection: PipelineChannelCollectionService,
    private readonly collections: DiscoveryCollectionService,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  onApplicationBootstrap(): void {
    this.#schedule(0)
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#isStopped = true
    clearTimeout(this.#timer)
    await this.#inFlight
    this.#logger.log('정기 수집 실행기 중지')
  }

  /**
   * 가장 최근에 지난 예정 시각을 아직 돌리지 않았으면 그 회차를 돈다. 돌린 회차 결과, 아니면 null.
   * 승인 채널 목록을 읽은 뒤에 회차를 맡는다(목록 읽기가 실패하면 회차를 쓰지 않고 던진다). 마지막 회차 행과 이번 회차 사이의
   * 예정 시각은 맡을 때 missed로 남긴다(행이 하나도 없는 첫 배포는 남기지 않는다). 끝나면 결과 수를 회차에 기록한다
   */
  async runDuePeriodicRound(): Promise<PeriodicRoundCount | null> {
    const slot = findLatestPeriodicSlot(this.clock.now())
    const channelIds = await this.channelCollection.listApprovedChannelIds()
    const latestSlot = await this.collections.findLatestPeriodicRoundSlot()
    const missedSlots = latestSlot === null ? [] : listPeriodicSlotsBetween(latestSlot, slot)
    const roundId = await this.collections.claimPeriodicRound(
      slot,
      missedSlots,
      channelIds.length,
      this.clock.now(),
    )
    if (roundId === null) return null
    const count = await this.#collectChannels(roundId, channelIds)
    await this.collections.finishPeriodicRound(
      roundId,
      toPeriodicRoundResult(count),
      this.clock.now(),
    )
    const stop = count.isStoppedByQuota ? ', YouTube 할당량 초과로 남은 채널 중단' : ''
    this.#logger.log(
      `정기 수집 회차 ${slot.toISOString()}: 완료 ${count.collected}·실패 ${count.failed}·건너뜀 ${count.skipped}채널, 새 잡 ${count.createdJobs}·재대기 ${count.requeuedJobs}, 쿼터(완료 채널 기준 추정) ${count.quotaUnits}${stop}`,
    )
    return count
  }

  async #collectChannels(
    roundId: number,
    channelIds: readonly string[],
  ): Promise<PeriodicRoundCount> {
    const count: PeriodicRoundCount = {
      collected: 0,
      failed: 0,
      skipped: 0,
      createdJobs: 0,
      requeuedJobs: 0,
      quotaUnits: 0,
      isStoppedByQuota: false,
    }
    for (const [index, channelId] of channelIds.entries()) {
      const outcome = await this.#collectChannel(roundId, channelId)
      if (outcome.status === 'collected') {
        count.collected += 1
        count.createdJobs += outcome.jobs.created
        count.requeuedJobs += outcome.jobs.requeued
        count.quotaUnits += outcome.quotaUnits
      } else if (outcome.status === 'failed' || outcome.status === 'error') {
        count.failed += 1
      } else {
        count.skipped += 1
      }
      if (outcome.status === 'failed' && outcome.code === 'quota_exceeded') {
        count.skipped += channelIds.length - index - 1
        count.isStoppedByQuota = true
        break
      }
    }
    return count
  }

  /** 채널 하나를 수집한다. 채널 수집 기능이 던지면(수집 시작·실패 기록의 DB 오류) 로그를 남기고 error로 돌려준다 */
  async #collectChannel(
    roundId: number,
    channelId: string,
  ): Promise<ChannelCollectionOutcome | { status: 'error' }> {
    try {
      return await this.channelCollection.collectChannel(channelId, 'scheduled', roundId)
    } catch (error) {
      this.#logger.warn(`정기 수집 채널 ${channelId} 실패: ${formatRelayFailure(error)}`)
      return { status: 'error' }
    }
  }

  #schedule(delayMs: number): void {
    if (this.#isStopped) return
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.#inFlight = this.#runOnce().then((nextDelay) => {
        this.#inFlight = undefined
        this.#schedule(nextDelay)
      })
    }, delayMs)
  }

  /**
   * 한 번 확인하고 다음 확인까지의 대기(ms)를 돌려준다. 확인하는 동안 새 예정 시각이 지났으면(회차가 늦게 끝남) 바로 다시 확인한다.
   * throw하지 않는다
   */
  async #runOnce(): Promise<number> {
    const checkedSlot = findLatestPeriodicSlot(this.clock.now())
    try {
      await this.runDuePeriodicRound()
    } catch (error) {
      this.#logger.error(
        `정기 수집 확인 실패: ${formatRelayFailure(error)}. ${PERIODIC_RETRY_MS / MS_PER_SECOND}초 뒤 다시 확인합니다.`,
      )
      return PERIODIC_RETRY_MS
    }
    const now = this.clock.now()
    if (findLatestPeriodicSlot(now) > checkedSlot) return 0
    return findNextPeriodicSlot(now).getTime() - now.getTime()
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
  findWorkerId(token: string): Promise<string | null> {
    return this.repository.findEnabledWorkerId(hashToken(token))
  }

  /** 워커를 등록하고 새 토큰 원문을 돌려준다(호출자가 한 번만 출력). 같은 ID가 있으면(폐기 포함) 거절 */
  async registerWorker(workerId: string): Promise<string> {
    assertWorkerId(workerId)
    const token = generateSecretToken()
    if (!(await this.repository.insertWorker(workerId, hashToken(token)))) {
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

/**
 * 워커 claim·heartbeat(ROLE=api 내부 API). 판정은 잡 행을 FOR UPDATE로 잠근 뒤 주입된 서버 시계 값 하나로 한다.
 * 거절의 세부 원인(세대·epoch·토큰·소유자·만료)은 서버 로그에만 남기고 응답에는 사유만 준다. 토큰 원문은 로그에 없다.
 */
@Injectable()
export class PipelineLeaseService {
  readonly #logger = new Logger('PipelineLease')

  constructor(
    private readonly repository: PipelineRepository,
    private readonly videos: DiscoveryVideoService,
    @Inject(LEASE_CONFIG) private readonly config: LeaseConfig,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * 실행 권한(lease)을 받는다. 200이면 state=RUNNING, lease_epoch·attempt가 1씩 오르고 새 토큰을 한 번만 준다.
   * claim을 이미 MAX_JOB_ATTEMPTS번 받은 잡은 같은 잠금 트랜잭션에서 FAILED(attempts-exhausted)로 끝내고 410 failed다.
   * 409 superseded(세대 불일치·종료), 410 failed(이미 FAILED), 423 lease-active(다른 lease 유효, retryAt), 404(잡 없음)는
   * 아무것도 쓰지 않는다.
   */
  async claimJob(workerId: string, jobKey: string, body: ClaimJobBody): Promise<ClaimGranted> {
    const leaseToken = generateSecretToken()
    const result = await this.repository.claimJob<ClaimRejection>(jobKey, (job) => {
      const now = this.clock.now()
      const deadlineKind = job?.kind === 'classify' ? 'summarize' : job?.kind
      const decision = decideClaim(job, body.generation, now, {
        ttlMs: this.config.ttlMs,
        deadlineMs: deadlineKind === undefined ? 0 : this.config.deadlineMs[deadlineKind],
      })
      if (decision.outcome === 'exhausted') {
        return {
          fail: { failureKind: ATTEMPTS_EXHAUSTED_FAILURE_KIND, failureStage: null, at: now },
          reject: decision,
        }
      }
      if (decision.outcome !== 'granted') return { reject: decision }
      return {
        write: {
          leaseTokenHash: hashToken(leaseToken),
          leaseOwner: workerId,
          claimedAt: now,
          leaseExpiresAt: decision.leaseExpiresAt,
          deadlineAt: decision.deadlineAt,
        },
      }
    })
    if ('reject' in result) {
      const decision = result.reject
      this.#logger.log(
        `claim 거절(${decision.outcome}): job=${jobKey} worker=${workerId}${describeClaimRejection(decision)}`,
      )
      throw createLeaseRejectionError(toLeaseRejectionBody(decision))
    }
    const { claimed } = result
    this.#logger.log(
      `claim 승인: job=${jobKey} worker=${workerId} epoch=${claimed.leaseEpoch} attempt=${claimed.attempt}`,
    )
    // kind와 params의 짝은 jobs_params_check가 잡 종류의 파라미터 계약과 같게 보장한다
    const granted = {
      jobKey: claimed.jobKey,
      generation: claimed.generation,
      leaseEpoch: claimed.leaseEpoch,
      leaseToken,
      leaseExpiresAt: claimed.leaseExpiresAt.toISOString(),
      deadlineAt: claimed.deadlineAt.toISOString(),
      kind: claimed.kind,
      videoId: claimed.videoId,
      params: claimed.params,
    }
    if (claimed.kind === 'transcribe') return granted as ClaimGranted
    if (claimed.kind === 'classify') {
      const input = await this.#loadClassifyInput(claimed.videoId)
      return { ...granted, input } as ClaimGranted
    }
    const input = await this.#loadSummarizeInput(claimed.params as SummarizeJobParams)
    return { ...granted, input } as ClaimGranted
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
      leaseTokenHash: hashToken(body.leaseToken),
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
      throw createLeaseRejectionError({ reason: decision.outcome })
    }
    return {
      leaseExpiresAt: result.extended.leaseExpiresAt.toISOString(),
      deadlineAt: result.extended.deadlineAt.toISOString(),
    }
  }

  /**
   * 요약 잡 실행 입력(워커는 DB를 읽지 않는다): 전사 리비전 세그먼트(ms → 초)와 수집한 영상 제목(없으면 빈 문자열).
   * 커밋 뒤에 읽는다. 리비전은 불변이고 제목은 실행 입력일 뿐이라 잡 행 잠금이 필요 없다
   */
  async #loadSummarizeInput(params: SummarizeJobParams): Promise<SummarizeJobInput> {
    const [transcript, title] = await Promise.all([
      this.repository.loadLatestTranscript(params.transcriptJobKey),
      this.videos.findVideoTitle(params.videoId),
    ])
    return {
      title: title ?? '',
      segments: transcript.segments.map((segment) => ({
        start: msToSeconds(segment.startMs),
        end: msToSeconds(segment.endMs),
        text: segment.text,
      })),
    }
  }
  /** 요약과 영상 정보는 요약 입력과 같이 claim 커밋 뒤 읽는다. */
  async #loadClassifyInput(videoId: string): Promise<ClassifyJobInput> {
    const [{ oneLine, keyPoints }, video] = await Promise.all([
      this.repository.loadLatestSummaryForClassification(videoId),
      this.videos.findVideoText(videoId),
    ])
    return {
      title: video?.title ?? '',
      description: video?.description ?? '',
      oneLine,
      keyPoints,
      examples: [],
    }
  }
}

/**
 * 워커 complete(ROLE=api 내부 API). 결과 리비전·영수증·잡 COMPLETED·후속 잡·outbox를 한 트랜잭션에서 쓴다.
 * - digest 재계산(422)·결과 계약 파싱·전사 반복 판정은 잠그기 전에 한다(16MB 본문의 CPU 작업이 행 잠금을 오래 잡지 않게).
 *   잡 종류는 job_key 접두사로 정한다(jobs_params_check가 접두사와 종류를 맞춰 둔다).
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
      throw createCompleteRejectionError('digest-invalid')
    }
    const kind = getCompletionJobKind(jobKey)
    const parsed = parseResult(kind, body.result)
    const repetition =
      'transcript' in parsed ? findTranscriptRepetition(parsed.transcript.segments) : null
    const leaseTokenHash = hashToken(body.leaseToken)
    const claim = {
      generation: body.generation,
      leaseEpoch: body.leaseEpoch,
      leaseTokenHash,
      workerId,
      digest: body.digest,
    }

    const result = await this.repository.completeJob<CompletionRejection>(
      jobKey,
      body.generation,
      ({ job, receipt, summaryModel }) => {
        const now = this.clock.now()
        const decision = decideComplete(job, receipt, claim, now)
        if (decision.outcome === 'replay') return { replay: true }
        if (decision.outcome !== 'accepted') return { reject: decision }
        if ('issues' in parsed) {
          return { reject: { outcome: 'invalid-result', issues: parsed.issues } }
        }
        // accepted면 잡이 있다
        const locked = job as LockedJob
        const input = { ...claim, at: now }
        if ('summary' in parsed) return decideSummaryWrite(locked, parsed.summary, input)
        if ('classification' in parsed)
          return decideClassificationWrite(locked, parsed.classification, input)
        return decideTranscriptWrite(locked, parsed.transcript, repetition, summaryModel, input)
      },
    )

    if ('reject' in result) {
      const decision = result.reject
      this.#logger.warn(
        `complete 거절(${decision.outcome}): ${context}${describeCompletionRejection(decision)}`,
      )
      throw createCompletionError(decision)
    }
    const { receipt } = result
    this.#logger.log(
      result.created
        ? `complete 승인: ${context} revision=${receipt.revisionId}${describeFollowUp(kind, result.followUpQueued, repetition)}`
        : `complete 재응답(같은 lease·digest): ${context} revision=${receipt.revisionId}`,
    )
    return { ...receipt, completedAt: receipt.completedAt.toISOString() }
  }
}

/**
 * 재시도·재전사 거절(출력해도 안전한 메시지만). CLI는 메시지를, 관리자 HTTP는 409를 낸다: 목록이 오래됐거나(다른 재시도·CLI가 먼저 처리)
 * 버튼을 두 번 누른 경우다
 */
export class JobRetryError extends ConflictException {}

/**
 * 잡 실패 종료: 워커 fail(ROLE=api 내부 API, complete와 같은 lease fencing)과 운영자 재실행(CLI jobs:failed·jobs:retry·jobs:rerun, 관리자 재시도·재전사).
 * 실패는 kind·단계만 기록한다(오류 원문 없음). 로그에는 jobKey·workerId·epoch·kind·단계·사유만 남긴다.
 */
@Injectable()
export class PipelineFailureService {
  readonly #logger = new Logger('PipelineFailure')

  constructor(
    private readonly repository: PipelineRepository,
    @Inject(LEASE_CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * 영구 실패를 기록하고 잡을 FAILED로 끝낸다. 200(같은 lease의 재전송이면 기존 기록), 409 lease-lost, 404 not-found.
   * 거절은 아무것도 쓰지 않는다.
   */
  async failJob(workerId: string, jobKey: string, body: FailJobBody): Promise<FailReceipt> {
    const context = `job=${jobKey} worker=${workerId} epoch=${body.leaseEpoch}`
    const claim = {
      generation: body.generation,
      leaseEpoch: body.leaseEpoch,
      leaseTokenHash: hashToken(body.leaseToken),
      workerId,
      kind: body.kind,
      stage: body.stage,
    }
    const result = await this.repository.failJob<FailRejectionDecision>(jobKey, (job) => {
      const now = this.clock.now()
      const decision = decideFail(job, claim, now)
      if (decision.outcome === 'replay') return { replay: true }
      if (decision.outcome !== 'accepted') return { reject: decision }
      return { write: { failureKind: body.kind, failureStage: body.stage, at: now } }
    })
    if ('reject' in result) {
      const decision = result.reject
      const detail = decision.outcome === 'lease-lost' ? ` 불일치=${decision.failed.join(',')}` : ''
      this.#logger.warn(`fail 거절(${decision.outcome}): ${context}${detail}`)
      throw createFailRejectionError(decision.outcome)
    }
    const { failed } = result
    this.#logger.warn(
      `${result.created ? 'fail 기록' : 'fail 재응답(같은 lease)'}: ${context} kind=${failed.failureKind} stage=${failed.failureStage ?? '없음'}`,
    )
    return {
      jobKey: failed.jobKey,
      generation: failed.generation,
      leaseEpoch: failed.leaseEpoch,
      // fail로 기록된 kind는 요청의 영구 실패 kind다(replay도 요청 kind와 같을 때만)
      kind: body.kind,
      stage: failed.failureStage,
      failedAt: failed.failedAt.toISOString(),
    }
  }

  /** FAILED 잡 목록(최근 실패 순) */
  listFailedJobs(): Promise<FailedJobSummary[]> {
    return this.repository.listFailedJobs()
  }

  /** FAILED·CANCELLED 잡을 새 세대(attempt 0)로 다시 대기시키고 그 세대를 돌려준다. 그 밖의 상태면 거절 */
  async retryFailedJob(jobKey: string): Promise<number> {
    const retried = await this.repository.retryFailedJob(jobKey, this.clock.now())
    if (retried === null) {
      throw new JobRetryError(`FAILED·CANCELLED 상태의 잡이 아닙니다(없거나 다른 상태): ${jobKey}`)
    }
    return retried.generation
  }

  /** 관리자 재시도: retryFailedJob(CLI jobs:retry와 같은 로직)의 결과를 응답 형태로 준다. FAILED·CANCELLED가 아니면 409 */
  async retryJob(jobKey: string): Promise<AdminJobRetryResponse> {
    return { jobKey, generation: await this.retryFailedJob(jobKey) }
  }

  /** 끝난(COMPLETED·FAILED·CANCELLED) 전사 잡을 새 세대(attempt 0)로 다시 실행하고 그 세대를 돌려준다. 조건이 맞지 않으면 거절 */
  async rerunTranscribeJob(jobKey: string): Promise<number> {
    const rerun = await this.repository.rerunTranscribeJob(jobKey, this.clock.now())
    if (rerun === null) {
      throw new JobRetryError(
        `완료·실패·취소된 전사만 재전사할 수 있습니다(없거나 진행 중이거나 요약이 진행 중): ${jobKey}`,
      )
    }
    return rerun.generation
  }

  /** 관리자 재전사: rerunTranscribeJob(CLI jobs:rerun과 같은 로직)의 결과를 응답 형태로 준다. 거절은 409 */
  async rerunJob(jobKey: string): Promise<AdminJobRerunResponse> {
    return { jobKey, generation: await this.rerunTranscribeJob(jobKey) }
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

/** 워커·lease 토큰 원문: 난수의 base64url. 원문은 발급 응답·등록 출력에서 한 번만 내보낸다 */
function generateSecretToken(): string {
  return randomBytes(SECRET_TOKEN_BYTES).toString('base64url')
}

/** 저장·비교용 SHA-256(hex). DB에는 이 값만 둔다 */
function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function assertWorkerId(workerId: string): void {
  if (!WORKER_ID_PATTERN.test(workerId)) {
    throw new WorkerRegistrationError(
      '워커 ID는 소문자·숫자로 시작하고 소문자·숫자·하이픈으로 된 63자 이하여야 합니다.',
    )
  }
}

/** claim 거절의 서버 로그용 세부 원인(응답에는 넣지 않는다) */
function describeClaimRejection(decision: ClaimRejection): string {
  switch (decision.outcome) {
    case 'superseded':
      return ` ${decision.detail}`
    case 'lease-active':
      return ` retryAt=${decision.retryAt.toISOString()}`
    case 'exhausted':
      return ` 시도 상한(attempt ${decision.attempt}) → FAILED(${ATTEMPTS_EXHAUSTED_FAILURE_KIND})`
    default:
      return ''
  }
}

/** claim 거절 판정 → 계약의 거절 본문. 시도 상한(exhausted)과 이미 FAILED는 같은 failed다 */
function toLeaseRejectionBody(decision: ClaimRejection): LeaseRejectionBody {
  switch (decision.outcome) {
    case 'lease-active':
      return { reason: LEASE_REJECTIONS.leaseActive, retryAt: decision.retryAt.toISOString() }
    case 'exhausted':
    case 'failed':
      return { reason: LEASE_REJECTIONS.failed }
    default:
      return { reason: decision.outcome }
  }
}

/** 거절 사유 → HTTP 예외(본문은 계약의 거절 형태: 사유와 423의 retryAt만) */
function createLeaseRejectionError(body: LeaseRejectionBody): HttpException {
  return new HttpException(body, LEASE_REJECTION_STATUS[body.reason])
}

function getCompletionJobKind(jobKey: string): PipelineJobKind {
  if (jobKey.startsWith(CLASSIFY_JOB_KEY_PREFIX)) return 'classify'
  if (jobKey.startsWith(SUMMARIZE_JOB_KEY_PREFIX)) return 'summarize'
  return 'transcribe'
}

/** 잡 종류의 결과 계약으로 파싱하고 정규화한다 */
function parseResult(kind: PipelineJobKind, result: Record<string, unknown>): ParsedResult {
  if (kind === 'classify') {
    const parsed = jobResultSchemas.classify.safeParse(result)
    return parsed.success
      ? { classification: parsed.data }
      : { issues: summarizeIssues(parsed.error) }
  }
  if (kind === 'summarize') {
    const parsed = summaryResultSchema.safeParse(result)
    return parsed.success
      ? { summary: normalizeSummary(parsed.data) }
      : { issues: summarizeIssues(parsed.error) }
  }
  const parsed = transcriptResultSchema.safeParse(result)
  return parsed.success
    ? { transcript: normalizeTranscript(parsed.data) }
    : { issues: summarizeIssues(parsed.error) }
}

/** 결과 계약 위반 위치(경로·코드만, 값 없음). 서버 로그용 */
function summarizeIssues(error: ResultParseError): string {
  return error.issues
    .slice(0, MAX_LOGGED_ISSUES)
    .map((issue) => `${issue.path.join('.') || '(루트)'}:${issue.code}`)
    .join(',')
}

/** summarize 결과: 요약 모델이 잡의 모델과 같으면 요약 리비전과 후속 분류 잡을 쓴다 */
function decideSummaryWrite(
  job: LockedJob,
  summary: NormalizedSummary,
  input: CompletionInput,
): CompletionStep {
  const params = job.params as SummarizeJobParams
  if (summary.model !== params.summaryModel) {
    return { reject: { outcome: 'invalid-result', issues: 'model:잡의 요약 모델과 다름' } }
  }
  const classifyParams = { videoId: params.videoId, classificationModel: params.summaryModel }
  return {
    write: {
      revision: {
        kind: 'summarize',
        generation: input.generation,
        leaseEpoch: input.leaseEpoch,
        videoId: params.videoId,
        summaryModel: params.summaryModel,
        summary,
        digest: input.digest,
        workerId: input.workerId,
      },
      leaseTokenHash: input.leaseTokenHash,
      at: input.at,
      followUp: {
        jobKey: classifyJobKey(classifyParams),
        kind: 'classify',
        videoId: params.videoId,
        params: classifyParams,
      },
    },
  }
}

function decideClassificationWrite(
  job: LockedJob,
  classification: ClassificationResult,
  input: CompletionInput,
): CompletionStep {
  const { videoId, classificationModel } = job.params as ClassifyJobParams
  if (classification.model !== classificationModel) {
    return { reject: { outcome: 'invalid-result', issues: 'model:잡의 분류 모델과 다름' } }
  }
  const { attempts: _attempts, ...decision } = classification
  return {
    write: {
      revision: {
        kind: 'classify',
        generation: input.generation,
        leaseEpoch: input.leaseEpoch,
        videoId,
        ...decision,
        digest: input.digest,
        workerId: input.workerId,
      },
      leaseTokenHash: input.leaseTokenHash,
      at: input.at,
      followUp: null,
    },
  }
}

/**
 * transcribe 결과: whisper 모델이 잡의 모델과 같으면 전사 리비전과 설정 요약 모델의 후속 summarize 잡을 쓴다.
 * 반복 전사는 리비전에 반복 구간을 싣고 후속 잡을 만들지 않는다(반복을 요약하지 않고, 재전사로 새 세대가 정상이면 요약이 따라온다)
 */
function decideTranscriptWrite(
  job: LockedJob,
  transcript: NormalizedTranscript,
  repetition: TranscriptRepetition | null,
  summaryModel: string,
  input: CompletionInput,
): CompletionStep {
  const { videoId, whisperModel } = job.params as TranscribeJobParams
  if (transcript.model !== whisperModel) {
    return { reject: { outcome: 'invalid-result', issues: 'model:잡의 whisper 모델과 다름' } }
  }
  return {
    write: {
      revision: {
        kind: 'transcribe',
        generation: input.generation,
        leaseEpoch: input.leaseEpoch,
        videoId,
        whisperModel,
        language: transcript.language,
        transcript,
        repetition,
        digest: input.digest,
        workerId: input.workerId,
      },
      leaseTokenHash: input.leaseTokenHash,
      at: input.at,
      followUp:
        repetition === null
          ? {
              jobKey: summarizeJobKey({ videoId, whisperModel, summaryModel }),
              kind: 'summarize',
              videoId,
              params: { videoId, transcriptJobKey: job.jobKey, summaryModel },
            }
          : null,
    },
  }
}

/** complete 거절의 서버 로그용 세부 원인(응답에는 넣지 않는다) */
function describeCompletionRejection(decision: CompletionRejection): string {
  switch (decision.outcome) {
    case 'lease-lost':
      return ` 불일치=${decision.failed.join(',')}`
    case 'invalid-result':
      return ` 위반=${decision.issues}`
    default:
      return ''
  }
}

function createCompletionError(decision: CompletionRejection): HttpException {
  if (decision.outcome === 'invalid-result') {
    return new BadRequestException('결과가 잡 종류의 결과 계약과 다릅니다.')
  }
  return createCompleteRejectionError(decision.outcome)
}

/** 계약 사유의 거절 응답(본문은 사유만) */
function createCompleteRejectionError(reason: CompleteRejection): HttpException {
  return new HttpException({ reason }, COMPLETE_REJECTION_STATUS[reason])
}

/** fail 거절 응답(본문은 사유만) */
function createFailRejectionError(reason: FailRejection): HttpException {
  return new HttpException({ reason }, FAIL_REJECTION_STATUS[reason])
}

/** 승인 로그의 후속 잡 표시. 반복은 구간 시각·횟수만 싣는다(전사 문장 없음) */
function describeFollowUp(
  kind: PipelineJobKind,
  isFollowUpQueued: boolean,
  repetition: TranscriptRepetition | null,
): string {
  if (kind === 'classify') return ''
  if (repetition !== null) {
    return ` 반복 감지로 요약 건너뜀(${repetition.startSec}~${repetition.endSec}초, ${repetition.repeats}회)`
  }
  const followUp = kind === 'transcribe' ? 'summarize' : 'classify'
  return isFollowUpQueued ? ` 후속 ${followUp} 대기` : ` 후속 ${followUp} 진행 중이라 그대로`
}

function toPeriodicRoundResult(count: PeriodicRoundCount): PeriodicRoundResult {
  return {
    stopReason: count.isStoppedByQuota ? 'quota_exceeded' : 'completed',
    collectedChannelCount: count.collected,
    failedChannelCount: count.failed,
    skippedChannelCount: count.skipped,
    createdJobCount: count.createdJobs,
    requeuedJobCount: count.requeuedJobs,
    quotaUnits: count.quotaUnits,
  }
}
