import { randomUUID } from 'node:crypto'
import type {
  ApprovedChannel,
  ChannelCollectionFailureCode,
  ChannelCollectionReason,
  Decision,
  DiscoveryPageTokenExpiredResponse,
  DiscoveryPreviewResponse,
  DiscoverySearchDefaultsResponse,
  DiscoverySearchRequest,
  DiscoverySearchResponse,
  DiscoveryUploadsResponse,
  HumanReview,
  HumanReviewHistoryResponse,
  HumanReviewResult,
  HumanVerdictReview,
  ManualChannelRejectedResponse,
  ManualChannelRequest,
  ManualChannelResponse,
  RawLogDetail,
  RawLogListResponse,
  RawLogSummary,
} from '@aitube/contracts'
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import type { AnyColumn, SQL } from 'drizzle-orm'
import type { YouTubeConfig } from '../../common/config/api-config.js'
import { YOUTUBE_CONFIG } from '../../common/config/api-config.module.js'
import { DbWriteError } from '../../common/database/db-write.js'
import {
  RawLogSaveError,
  YouTubePageTokenExpiredError,
  YouTubeQuotaExceededError,
} from '../../common/youtube/youtube-list.client.js'
import {
  RAW_LOG_TTL_SECONDS,
  type RawLogMetadata,
  RawLogReadError,
  YouTubeRawLogRepository,
} from '../../common/youtube/youtube-raw-log.repository.js'
import type { YouTubeChannel, YouTubePlaylistItem } from './client/youtube.types.js'
import {
  type FetchedList,
  toRecentVideo,
  toUploadEntry,
  toVideoFacts,
  YOUTUBE_CLIENT_FACTORY,
  type YouTubeClientFactory,
} from './client/youtube-discovery.client.js'
import {
  COLLECTION_MAX_VIDEOS,
  COLLECTION_STALE_RUNNING_MS,
  computeWindowStart,
  nextRetryDelayMs,
  pickNewest,
  type SelectedVideo,
  selectCollectable,
  splitByWindow,
} from './domain/channel-collection.js'
import { evaluateChannel, RULE_VERSION } from './domain/channel-filter.js'
import { CHANNEL_REFERENCE_MESSAGE, parseChannelReference } from './domain/channel-reference.js'
import {
  DISCOVERY_SEARCH_DEFAULTS,
  DISCOVERY_SEARCH_ORDERS,
  DISCOVERY_SEARCH_TOPICS,
} from './domain/discovery-search.js'
import {
  type HumanReviewInput,
  isSameHumanReview,
  normalizeHumanReview,
} from './domain/human-review.js'
import {
  ChannelCollectionRepository,
  type CollectionStart,
  type CollectionStartRejection,
  type FiredSchedule,
  type PeriodicRoundRecord,
  type PeriodicRoundResult,
  type RevokedCollection,
  type StartedCollection,
} from './repository/channel-collection.repository.js'
import {
  type CollectedVideo,
  DiscoveryRepository,
  type RunFailure,
  type VideoText,
} from './repository/discovery.repository.js'
import {
  type HumanLabelRow,
  toChannelProfile,
  type VerdictLabelRow,
} from './repository/discovery-row.mapper.js'

/** pipeline 관리자 목록과 대표 요약에 붙이는 수집 영상 정보 */
/** pipeline 채널 수집 기능·예약 실행기가 다루는 값(DiscoveryCollectionService) */
export type {
  CollectedVideo,
  CollectionStart,
  CollectionStartRejection,
  FiredSchedule,
  PeriodicRoundRecord,
  PeriodicRoundResult,
  RevokedCollection,
  StartedCollection,
}

/** pipeline이 잡 집계를 붙여 응답을 만드는 승인 채널 1개: 응답 필드(집계 제외)와 채널에서 수집한 영상 ID */
export type ApprovedChannelSource = Omit<ApprovedChannel, 'progress'> & {
  collectedVideoIds: string[]
}

/** 성공한 YouTube 단계: 고른 영상 ID(최신순), 쓴 쿼터 추정, YouTube 호출을 다시 시도한 횟수 */
export interface CollectionResult {
  videoIds: string[]
  quotaUnits: number
  retryCount: number
}

/** 재시도 사이 기다리기(테스트는 바로 돌아오는 함수로 바꾼다) */
export type CollectionSleep = (ms: number) => Promise<void>
export const COLLECTION_SLEEP = Symbol('COLLECTION_SLEEP')

/** 고른 영상(최신순, 최대 COLLECTION_MAX_VIDEOS편)과 쓴 쿼터 추정 */
interface CollectableVideos {
  videos: SelectedVideo[]
  quotaUnits: number
}

type YouTubeClient = ReturnType<YouTubeClientFactory>

/** YouTube 단계 안에서 다시 시도한 횟수(호출마다 센다) */
interface RetryState {
  count: number
}

export type DecisionCounts = Record<Decision, number>

type FetchUploadsResult = Omit<DiscoveryUploadsResponse, 'estimatedQuotaUnits'>

type UploadsOutcome =
  | { fetched: FetchedList<YouTubePlaylistItem> }
  | { quotaStop: string }
  | { failure: string }

export interface ReevaluateResult {
  ruleVersion: string
  evaluatedCount: number
  updatedCount: number
  skipped: number
  changedCount: number
  before: DecisionCounts
  after: DecisionCounts
}

export const MISSING_API_KEY_MESSAGE =
  'YOUTUBE_API_KEY를 aitube-core/.env.local에 설정한 뒤 다시 실행하세요. (API를 호출하지 않았습니다)'

/** 판정 이력 조회 상한(append-only라 채널당 행이 적다. 넘으면 최신 100건만) */
export const HUMAN_REVIEW_HISTORY_LIMIT = 100

/** 쿼터 단가(units): search.list 100, channels.list·playlistItems.list·videos.list 1 */
const SEARCH_QUOTA_UNITS = 100
const CHANNELS_QUOTA_UNITS = 1
const LIST_QUOTA_UNITS = 1
const MS_PER_SECOND = 1000
const MANUAL_APPROVAL_REASON = '관리자 직접 추가'

/**
 * 발굴 모듈의 공개 서비스.
 * - 프리뷰(HTTP): 저장된 후보를 응답 계약 모양으로 돌려준다.
 * - 수동 수집·재평가(CLI src/cli.ts가 호출, 출력은 CLI): 수집 명령 순서는 API 키 확인 → Postgres 사전 점검 →
 *   Mongo 연결·인덱스 확인 → YouTube API 호출. 앞 단계가 하나라도 실패하면 API를 호출하지 않는다.
 *   모든 응답은 가공 전에 Mongo에 원본으로 저장된다(fail-closed).
 */
@Injectable()
export class DiscoveryService {
  readonly #logger = new Logger(DiscoveryService.name)

  constructor(
    private readonly repository: DiscoveryRepository,
    private readonly rawLog: YouTubeRawLogRepository,
    @Inject(YOUTUBE_CLIENT_FACTORY) private readonly createClient: YouTubeClientFactory,
    @Inject(YOUTUBE_CONFIG) private readonly youtube: YouTubeConfig,
  ) {}

  async getRawLogList(entityId: string): Promise<RawLogListResponse> {
    const rows = await this.#readRawLog(() => this.rawLog.listByEntityId(entityId))
    return { entityId, items: rows.map(toRawLogSummary) }
  }

  async getRawLog(id: string): Promise<RawLogDetail> {
    const row = await this.#readRawLog(() => this.rawLog.findById(id))
    if (row === null) throw new NotFoundException('보관 중인 원본 응답을 찾을 수 없습니다.')
    return { ...toRawLogSummary(row), params: row.params, body: row.body }
  }

  getSearchDefaults(): DiscoverySearchDefaultsResponse {
    return {
      ...DISCOVERY_SEARCH_DEFAULTS,
      orders: DISCOVERY_SEARCH_ORDERS,
      topicIds: DISCOVERY_SEARCH_TOPICS,
    }
  }

  /** 저장된 발굴 후보를 응답 계약 모양으로 바꾼다(시각은 ISO 문자열, 내부 관리 컬럼은 싣지 않음). */
  async getPreview(): Promise<DiscoveryPreviewResponse> {
    const { channels, summary } = await this.repository.loadPreview()
    return {
      summary,
      channels: channels.map((channel) => ({
        channelId: channel.channelId,
        title: channel.title,
        customUrl: channel.customUrl,
        thumbnailUrl: channel.thumbnailUrl,
        description: channel.description,
        publishedAt: toIsoOrNull(channel.publishedAt),
        country: channel.country,
        defaultLanguage: channel.defaultLanguage,
        subscriberCount: channel.subscriberCount,
        hiddenSubscriberCount: channel.hiddenSubscriberCount,
        videoCount: channel.videoCount,
        viewCount: channel.viewCount,
        uploadsPlaylistId: channel.uploadsPlaylistId,
        decision: channel.decision,
        reasons: channel.reasons,
        signals: channel.signals,
        ruleVersion: channel.ruleVersion,
        evaluatedAt: channel.evaluatedAt.toISOString(),
        lastFetchedAt: channel.lastFetchedAt.toISOString(),
        // REJECT 채널은 저장된 영상이 있어도 항상 빈 배열
        recentVideos:
          channel.decision === 'reject'
            ? []
            : channel.recentVideos.map((video) => ({
                videoId: video.videoId,
                title: video.title,
                description: video.description,
                publishedAt: toIsoOrNull(video.publishedAt),
                thumbnailUrl: video.thumbnailUrl,
              })),
        humanReview: channel.humanReview ? toVerdictReview(channel.humanReview) : null,
        humanReviewCount: channel.humanReviewCount,
      })),
    }
  }

  /** 채널의 관리자 판정 이력(최신순, 최대 HUMAN_REVIEW_HISTORY_LIMIT건). 후보가 없으면 404, 이력이 없으면 빈 배열 */
  async getChannelReviewList(channelId: string): Promise<HumanReviewHistoryResponse> {
    const rows = await this.repository.listHumanLabels(channelId, HUMAN_REVIEW_HISTORY_LIMIT)
    if (rows === null) throw new NotFoundException('발굴 후보 채널을 찾을 수 없습니다.')
    return { channelId, items: rows.map(toHumanReview) }
  }

  /**
   * 관리자 판정을 이력에 추가한다. reviewedBy는 인증 가드가 확인한 서버 값만 받는다(요청 본문·헤더 아님).
   * 잘못된 사유 조합 400, 후보 없음 404. 같은 requestKey는 채널·정규화 판정이 같으면 기존 기록을 돌려주고 다르면 409.
   */
  async saveChannelReview(
    channelId: string,
    requestKey: string,
    input: HumanReviewInput,
    reviewedBy: string,
  ): Promise<HumanReviewResult> {
    const normalized = normalizeHumanReview(input)
    if (!normalized.ok) throw new BadRequestException(normalized.message)

    const saved = await this.repository.addHumanLabel({
      ...normalized.value,
      channelId,
      requestKey,
      reviewedBy,
    })
    if (saved.kind === 'candidate_missing') {
      throw new NotFoundException('발굴 후보 채널을 찾을 수 없습니다.')
    }
    const { row } = saved
    if (
      saved.kind === 'existing' &&
      !(row.channelId === channelId && isSameHumanReview(row, normalized.value))
    ) {
      throw new ConflictException(
        '이미 다른 판정에 사용한 requestKey입니다. 새 키로 다시 저장하세요.',
      )
    }
    return { ...toHumanReview(row), channelId: row.channelId, requestKey: row.requestKey }
  }

  async addManualChannel(
    request: ManualChannelRequest,
    reviewedBy: string,
  ): Promise<ManualChannelResponse> {
    const reference = parseChannelReference(request.input)
    if (!reference) throw new BadRequestException(CHANNEL_REFERENCE_MESSAGE)

    const client = this.createClient(await this.#preflight(), this.rawLog)
    const { channel, fetchedAt } = await client.findChannel(reference)
    if (!channel) throw new NotFoundException('채널을 찾을 수 없습니다')

    const evaluated = evaluateFetchedChannel(channel, fetchedAt)
    const { channelId, title } = evaluated
    const note = request.note?.trim()
    const result = await this.repository.saveManualApproval(
      evaluated,
      {
        status: 'approved',
        reasonCode: null,
        reasonText: note ? `${MANUAL_APPROVAL_REASON} — ${note}` : MANUAL_APPROVAL_REASON,
        requestKey: randomUUID(),
        reviewedBy,
      },
      request.confirmRejected === true,
    )
    if (result === 'previously_rejected') {
      const response: ManualChannelRejectedResponse = {
        code: 'PREVIOUSLY_REJECTED',
        channelId,
        title,
      }
      throw new ConflictException(response)
    }
    return { result, channelId, title }
  }

  /**
   * search.list 1페이지 → 채널 ID 중복 제거 → channels.list 1배치 → 1차 필터 → channel_candidates upsert.
   * 사전 점검을 통과하면 첫 YouTube 요청 전에 discovery.runs 시작 행을 커밋한다(실패하면 API 호출 없음).
   * YouTube 호출·Mongo 원본 저장은 PG 트랜잭션 밖이고, 후보 저장과 성공 기록은 한 트랜잭션이다.
   * 실패하면 확인한 건수와 안전한 단계·코드를 별도로 기록하고 원래 오류를 그대로 던진다.
   */
  async fetchChannels(
    request: DiscoverySearchRequest = DISCOVERY_SEARCH_DEFAULTS,
  ): Promise<DiscoverySearchResponse> {
    const apiKey = await this.#preflight()
    const { query, order, regionCode, relevanceLanguage, topicId, pageToken } = request
    const runId = await this.repository.startRun(query, {
      query,
      order,
      regionCode,
      relevanceLanguage,
      topicId,
      hasPageToken: pageToken !== undefined,
    })
    const client = this.createClient(apiKey, this.rawLog)
    const failure: RunFailure = {
      stage: 'search',
      code: 'unexpected',
      searchCount: null,
      uniqueChannelCount: null,
      evaluatedCount: null,
    }
    try {
      const search = (await client.searchChannels(request)).data
      const ids = [
        ...new Set(search.items.map((item) => item.id?.channelId).filter((id) => id !== undefined)),
      ]
      failure.searchCount = search.items.length
      failure.uniqueChannelCount = ids.length

      // ID가 없으면 channels.list를 호출하지 않는다
      failure.stage = 'channels'
      const fetched = ids.length > 0 ? await client.getChannels(ids) : null

      // last_fetched_at·evaluated_at = 원본 저장이 끝난 channels.list 문서의 fetchedAt(같은 값)
      failure.stage = 'evaluate'
      const evaluated = fetched
        ? fetched.data.items.map((channel) => evaluateFetchedChannel(channel, fetched.fetchedAt))
        : []
      failure.evaluatedCount = evaluated.length

      failure.stage = 'save'
      const summary = {
        searchCount: search.items.length,
        uniqueChannelCount: ids.length,
        evaluatedCount: evaluated.length,
        estimatedQuotaUnits: SEARCH_QUOTA_UNITS + (ids.length > 0 ? CHANNELS_QUOTA_UNITS : 0),
      }
      const { inserted, updated } = await this.repository.saveFetchResult(
        runId,
        evaluated,
        fetched?.fetchedAt ?? null,
        summary,
      )

      return {
        ...summary,
        counts: countDecisions(evaluated.map((channel) => channel.decision)),
        written: inserted + updated,
        nextPageToken: search.nextPageToken ?? null,
      }
    } catch (error) {
      await this.#recordFailure(runId, { ...failure, code: toFailureCode(error, failure.stage) })
      if (error instanceof YouTubePageTokenExpiredError) {
        const response: DiscoveryPageTokenExpiredResponse = {
          code: 'PAGE_TOKEN_EXPIRED',
          message: error.message,
        }
        throw new ConflictException(response)
      }
      throw error
    }
  }

  /**
   * REJECT가 아니고 업로드 재생목록이 있는 채널마다 최근 업로드 10편(playlistItems.list, 1 unit)을 받아 upsert한다.
   * 채널마다 별도 트랜잭션이라 중단 전에 저장한 채널은 남는다.
   * 원본 저장 실패·DB 실패는 전체 중단, quotaExceeded는 그 채널에서 중단, 그 밖의 API 오류는 기록하고 계속한다.
   */
  async fetchUploads({
    shouldSkipChannelsWithVideos = false,
  }: {
    shouldSkipChannelsWithVideos?: boolean
  } = {}): Promise<FetchUploadsResult> {
    // 사전 점검을 마친 뒤에만 클라이언트를 만든다
    const client = this.createClient(await this.#preflight(), this.rawLog)
    const targets = await this.repository.listUploadTargets(shouldSkipChannelsWithVideos)
    const result: FetchUploadsResult = {
      targetCount: targets.length,
      succeeded: 0,
      failures: [],
      videoCount: 0,
      calls: 0,
      quotaStop: null,
    }
    for (const { channelId, playlistId } of targets) {
      result.calls += 1
      const outcome = await fetchRecentUploads(() => client.getRecentUploads(playlistId))
      if ('quotaStop' in outcome) {
        result.quotaStop = { message: outcome.quotaStop, at: result.calls }
        break
      }
      if ('failure' in outcome) {
        result.failures.push({ channelId, reason: outcome.failure })
        continue
      }
      const { fetched } = outcome
      // last_fetched_at = 원본 저장이 끝난 playlistItems 문서의 fetchedAt(같은 값)
      const videos = fetched.data.items.map(toRecentVideo).filter((video) => video !== null)
      result.videoCount += await this.repository.upsertVideos(channelId, videos, fetched.fetchedAt)
      result.succeeded += 1
    }
    return result
  }

  async fetchMissingUploads(): Promise<DiscoveryUploadsResponse> {
    const result = await this.fetchUploads({ shouldSkipChannelsWithVideos: true })
    return { ...result, estimatedQuotaUnits: result.calls * LIST_QUOTA_UNITS }
  }

  /**
   * 저장된 입력값으로 1차 필터를 다시 돌려 판정만 갱신한다. YouTube API·Mongo를 쓰지 않는다.
   * 읽은 뒤 다시 수집된 채널(last_fetched_at 변경)은 건너뛰고, 집계는 실제 갱신 결과 기준(건너뛴 채널은 이전 판정 유지).
   */
  async reevaluate(): Promise<ReevaluateResult> {
    const stored = await this.repository.listForReevaluation()
    const evaluatedAt = new Date()
    const evaluated = stored.map(({ input }) => ({
      ...evaluateChannel(input),
      ruleVersion: RULE_VERSION,
      evaluatedAt,
    }))
    const { updatedIds, skipped } = await this.repository.updateEvaluations(
      evaluated.map((channel, index) => ({ channel, lastFetchedAt: stored[index].lastFetchedAt })),
    )

    const applied = new Set(updatedIds)
    const after = stored.map((row, index) =>
      applied.has(row.input.id) ? evaluated[index].decision : row.decision,
    )
    return {
      ruleVersion: RULE_VERSION,
      evaluatedCount: evaluated.length,
      updatedCount: updatedIds.length,
      skipped,
      changedCount: after.filter((decision, index) => decision !== stored[index].decision).length,
      before: countDecisions(stored.map((row) => row.decision)),
      after: countDecisions(after),
    }
  }

  /** 키 확인 → Postgres 사전 점검 → Mongo 연결·인덱스 확인. 통과하면 API 키를 돌려준다. */
  async #preflight(): Promise<string> {
    const { apiKey } = this.youtube
    if (!apiKey) throw new Error(MISSING_API_KEY_MESSAGE)
    await this.repository.checkReady()
    await this.rawLog.ensureIndexes()
    return apiKey
  }

  async #readRawLog<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read()
    } catch (error) {
      if (!(error instanceof RawLogReadError)) throw error
      this.#logger.warn(`원본 응답 조회 실패: ${error.message}`)
      throw new ServiceUnavailableException('원본 응답 저장소에 연결할 수 없습니다.')
    }
  }

  /** 실패 종료 기록. 이 기록이 실패해도 원래 오류를 가리지 않는다(실행 행은 started = 종료 미확인으로 남음). */
  async #recordFailure(runId: string, failure: RunFailure): Promise<void> {
    try {
      await this.repository.failRun(runId, failure)
    } catch (error) {
      const reason = error instanceof DbWriteError ? error.message : '알 수 없는 오류'
      this.#logger.warn(`수집 실행 실패 기록 저장 실패(실행 ${runId}): ${reason}`)
    }
  }
}

/**
 * 다른 기능(pipeline 요약 잡 입력·관리자 잡 목록·대표 요약 읽기·공개 피드의 승인 채널 조건·승인 채널 목록)에 공개하는
 * discovery 조회(Postgres만)
 */
@Injectable()
export class DiscoveryVideoService {
  constructor(private readonly repository: DiscoveryRepository) {}

  listApprovedChannelIds(): Promise<string[]> {
    return this.repository.listApprovedChannelIds()
  }

  /**
   * 현재 판정이 승인인 채널(최신 승인순): 승인일·승인자·승인 당시 사본(없으면 null)·현재 채널 정보(표시 필드만)·
   * 그 승인의 수집 예약 상태와 채널에서 수집한 영상 ID
   */
  async listApprovedChannels(): Promise<ApprovedChannelSource[]> {
    const rows = await this.repository.listApprovedChannels()
    return rows.map((row) => ({
      channelId: row.channelId,
      approvedAt: row.approvedAt.toISOString(),
      approvedBy: row.approvedBy,
      snapshot: row.snapshot,
      current: toChannelProfile(row.channel),
      collection: row.collection,
      collectedVideoIds: row.collectedVideoIds,
    }))
  }

  /**
   * 영상 ID 열(videoId)의 채널(승인 채널 수집 영상 우선, 없으면 심사용 최근 업로드)의 최신 판정이 승인일 때만 참인 SQL 조건
   * (pipeline 대표 요약 읽기가 쪽 나누기 전에 건다). 채널을 모르는 영상과 최신이 보류·거절·심사 초기화인 채널의 영상은 참이 아니다
   */
  buildApprovedChannelVideoCondition(videoId: AnyColumn): SQL {
    return this.repository.buildApprovedChannelVideoCondition(videoId)
  }

  /** 승인 채널 수집 영상의 게시 시각을 우선하는 SQL 열 식 */
  buildVideoPublishedAtExpression(videoId: AnyColumn): SQL<Date | null> {
    return this.repository.buildVideoPublishedAtExpression(videoId)
  }

  /** 승인 채널 수집 시점 통계 서브쿼리(조회수를 받은 영상만) */
  buildCollectedVideoStats() {
    return this.repository.buildCollectedVideoStats()
  }

  /** 수집한 영상의 제목. 수집하지 않은 영상(수동 제출 등)이면 null */
  findVideoTitle(videoId: string): Promise<string | null> {
    return this.repository.findVideoTitle(videoId)
  }

  findVideoText(videoId: string): Promise<VideoText | null> {
    return this.repository.findVideoText(videoId)
  }

  /** 수집한 영상의 표시 정보. 수집하지 않은 영상은 빠진다 */
  findCollectedVideos(videoIds: readonly string[]): Promise<Map<string, CollectedVideo>> {
    return this.repository.findCollectedVideos(videoIds)
  }
}

/**
 * 수집 기록 읽기(일일 요약용, Postgres만: YouTube 설정·Mongo 없음). 정기 수집 회차 행은 pipeline PipelineDailyReportService가
 * 판정하고, 구간 새 영상 수는 ops가 읽는다
 */
@Injectable()
export class DiscoveryCollectionReportService {
  constructor(private readonly collections: ChannelCollectionRepository) {}

  /** 예정 시각이 [start, end)인 정기 수집 회차와 회차별 새 영상 수(일일 요약의 회차 판정 재료) */
  listPeriodicRounds(start: Date, end: Date): Promise<PeriodicRoundRecord[]> {
    return this.collections.listPeriodicRounds(start, end)
  }

  /** finished_at이 [start, end)인 완료 수집 전체의 새 영상 수 합(기록 전이 섞이면 null) */
  sumCollectedNewVideos(start: Date, end: Date): Promise<number | null> {
    return this.collections.sumCollectedNewVideos(start, end)
  }
}

/**
 * 채널 수집 기능의 discovery 단계(pipeline PipelineChannelCollectionService가 부른다). 수집 시작(승인 상태 확인·채널당 하나),
 * YouTube 단계(사전 점검 키 → Postgres → Mongo → 업로드 재생목록·영상 상세, 원본은 가공 전에 Mongo 저장, fail-closed → 고른 영상 저장),
 * 결과 기록을 맡는다. 승인 예약 집기·결과와 승인 취소 처리 기록도 여기 있다. 잡 생성·취소는 pipeline이 한다.
 */
@Injectable()
export class DiscoveryCollectionService {
  constructor(
    private readonly collections: ChannelCollectionRepository,
    private readonly repository: DiscoveryRepository,
    private readonly rawLog: YouTubeRawLogRepository,
    @Inject(YOUTUBE_CLIENT_FACTORY) private readonly createClient: YouTubeClientFactory,
    @Inject(YOUTUBE_CONFIG) private readonly youtube: YouTubeConfig,
    @Inject(COLLECTION_SLEEP) private readonly sleep: CollectionSleep,
  ) {}

  /**
   * 채널 수집을 시작한다: 최신 판정이 승인이고 같은 채널 수집이 진행 중이 아닐 때만 running 행을 넣는다(정기 수집은 회차 roundId를 잇는다).
   * 그 채널에서 COLLECTION_STALE_RUNNING_MS 넘게 끝나지 않은 수집은 먼저 interrupted로 끝낸다
   */
  startCollection(
    channelId: string,
    reason: ChannelCollectionReason,
    roundId: number | null,
    now: Date,
  ): Promise<CollectionStart> {
    return this.collections.startCollection(channelId, reason, roundId, now, staleBefore(now))
  }

  /**
   * 채널 업로드 재생목록에서 최근 기간의 영상을 최신순으로 읽어 쇼츠·생방송·예정을 빼고 최대 COLLECTION_MAX_VIDEOS편을 저장한다.
   * YouTube 일시 오류는 COLLECTION_RETRY_DELAYS_MS 간격으로 다시 부른다. 실패는 코드·재시도 횟수만 담은 오류로 던진다
   */
  async collectChannelVideos(collection: StartedCollection, now: Date): Promise<CollectionResult> {
    const retries: RetryState = { count: 0 }
    try {
      const { apiKey } = this.youtube
      if (!apiKey) throw new CollectionKeyMissingError()
      await this.repository.checkReady()
      await this.rawLog.ensureIndexes()
      const client = this.createClient(apiKey, this.rawLog)
      // 업로드 재생목록이 없는 채널은 YouTube를 부르지 않고 0편으로 끝낸다
      const listed =
        collection.playlistId === null
          ? { videos: [], quotaUnits: 0 }
          : await listCollectableVideos(client, collection.playlistId, now, (call) =>
              this.#callYouTube(call, retries),
            )
      await this.collections.saveCollectedVideos(collection, listed.videos, now)
      return {
        videoIds: listed.videos.map((video) => video.videoId),
        quotaUnits: listed.quotaUnits,
        retryCount: retries.count,
      }
    } catch (error) {
      throw createCollectionError(toCollectionFailureCode(error), retries.count)
    }
  }

  /** newVideoCount: 이번 수집으로 전사 잡이 새로 생긴 영상 수(pipeline이 잡 생성 결과에서 넘긴다) */
  completeCollection(
    collection: StartedCollection,
    result: CollectionResult,
    newVideoCount: number,
    at: Date,
  ): Promise<void> {
    return this.collections.completeCollection(
      collection.id,
      {
        videoCount: result.videoIds.length,
        newVideoCount,
        quotaUnits: result.quotaUnits,
        retryCount: result.retryCount,
      },
      at,
    )
  }

  /** 수집을 실패로 끝내고 안전한 코드만 남긴다(원본 메시지·예외는 저장하지 않는다). 남긴 코드 */
  async failCollection(
    collection: StartedCollection,
    error: unknown,
    at: Date,
  ): Promise<ChannelCollectionFailureCode> {
    const failure =
      error instanceof ChannelCollectionError
        ? error
        : createCollectionError(toCollectionFailureCode(error), 0)
    await this.collections.failCollection(collection.id, failure.code, failure.retryCount, at)
    return failure.code
  }

  /** COLLECTION_STALE_RUNNING_MS 넘게 끝나지 않은 모든 수집을 interrupted로 끝낸다. 끝낸 수 */
  failStaleCollections(now: Date): Promise<number> {
    return this.collections.failStaleCollections(staleBefore(now), now)
  }

  /** 실행 시각이 지난 승인 예약 하나를 집는다(한 번만 집힌다). 없으면 null */
  fireDueSchedule(now: Date): Promise<FiredSchedule | null> {
    return this.collections.fireDueSchedule(now)
  }

  /** 기록된 정기 수집 회차 중 가장 늦은 예정 시각(없으면 null: 첫 배포) */
  findLatestPeriodicRoundSlot(): Promise<Date | null> {
    return this.collections.findLatestPeriodicRoundSlot()
  }

  /** 정기 수집 회차 slot을 맡고(같은 예정 시각은 한 번만) 회차 ID, 이미 맡았으면 null. 놓친 예정 시각은 같은 트랜잭션에서 missed로 남긴다 */
  claimPeriodicRound(
    slot: Date,
    missedSlots: readonly Date[],
    plannedChannelCount: number,
    now: Date,
  ): Promise<number | null> {
    return this.collections.claimPeriodicRound(slot, missedSlots, plannedChannelCount, now)
  }

  finishPeriodicRound(roundId: number, result: PeriodicRoundResult, now: Date): Promise<void> {
    return this.collections.finishPeriodicRound(roundId, result, now)
  }

  /** 집은 예약이 시작한 수집(시작하지 않았으면 null → 건너뜀)을 기록한다 */
  recordScheduleOutcome(scheduleId: number, collectionId: number | null): Promise<void> {
    return this.collections.recordScheduleOutcome(scheduleId, collectionId)
  }

  /** 승인 취소 표시가 있고 아직 처리하지 않은 수집 */
  listRevokedCollections(): Promise<RevokedCollection[]> {
    return this.collections.listRevokedCollections()
  }

  /** 채널에서 수집한 영상 ID(모든 수집) */
  listCollectedVideoIds(channelId: string): Promise<string[]> {
    return this.collections.listCollectedVideoIds(channelId)
  }

  markRevocationHandled(collection: RevokedCollection, at: Date): Promise<void> {
    return this.collections.markRevocationHandled(collection, at)
  }

  /** YouTube 호출 1번. 일시 오류면 재시도 규칙(domain nextRetryDelayMs)대로 기다렸다 다시 부르고 retries를 센다 */
  async #callYouTube<T>(call: () => Promise<T>, retries: RetryState): Promise<T> {
    for (;;) {
      const outcome = await attemptYouTubeCall(call)
      if ('value' in outcome) return outcome.value
      const delayMs = nextRetryDelayMs(toCollectionFailureCode(outcome.failure), retries.count)
      if (delayMs === null) throw outcome.failure
      retries.count += 1
      await this.sleep(delayMs)
    }
  }
}

/** 수집에 API 키가 없음(설정 누락) */
class CollectionKeyMissingError extends Error {}

/** YouTube 호출의 API 오류(원본 저장·쿼터 초과 외). 기록에는 코드만 남긴다 */
class YouTubeCallError extends Error {}

/** YouTube 단계 실패: 저장할 코드와 그때까지 다시 시도한 횟수 */
class ChannelCollectionError extends Error {
  code: ChannelCollectionFailureCode = 'unexpected'
  retryCount = 0
}

/**
 * 업로드 재생목록을 최신순 페이지로 읽어 수집할 영상을 고른다. 페이지(50편)마다 playlistItems.list 1번과
 * 기간 안 영상의 videos.list 1번을 부르고, 기간 경계를 넘었거나 다음 페이지가 없거나 다 채우면 멈춘다
 */
async function listCollectableVideos(
  client: YouTubeClient,
  playlistId: string,
  now: Date,
  callYouTube: <T>(call: () => Promise<T>) => Promise<T>,
): Promise<CollectableVideos> {
  const windowStart = computeWindowStart(now)
  const selected: SelectedVideo[] = []
  let quotaUnits = 0
  let pageToken: string | undefined
  let isDone = false
  while (!isDone) {
    const page = (await callYouTube(() => client.listUploadsPage(playlistId, pageToken))).data
    quotaUnits += LIST_QUOTA_UNITS
    const entries = page.items.map(toUploadEntry).filter((entry) => entry !== null)
    const { inWindow, isBoundaryCrossed } = splitByWindow(entries, windowStart)
    if (inWindow.length > 0) {
      const ids = inWindow.map((entry) => entry.videoId)
      const details = await callYouTube(() => client.getVideos(ids))
      quotaUnits += LIST_QUOTA_UNITS
      const facts = toVideoFacts(details.data.items, details.fetchedAt)
      selected.push(...selectCollectable(inWindow, facts))
    }
    pageToken = page.nextPageToken
    isDone =
      isBoundaryCrossed || pageToken === undefined || selected.length >= COLLECTION_MAX_VIDEOS
  }
  return { videos: pickNewest(selected), quotaUnits }
}

/** YouTube 호출 1번의 결과 또는 구분한 실패 */
async function attemptYouTubeCall<T>(
  call: () => Promise<T>,
): Promise<{ value: T } | { failure: Error }> {
  try {
    return { value: await call() }
  } catch (error) {
    return { failure: toYouTubeCallFailure(error) }
  }
}

function evaluateFetchedChannel(channel: YouTubeChannel, fetchedAt: Date) {
  return { ...evaluateChannel(channel), ruleVersion: RULE_VERSION, evaluatedAt: fetchedAt }
}

/** 클라이언트 호출 오류 → 원본 저장 실패·쿼터 초과는 그대로, 그 밖은 YouTube API 오류(일시 오류로 보고 다시 부른다) */
function toYouTubeCallFailure(error: unknown): Error {
  if (error instanceof RawLogSaveError || error instanceof YouTubeQuotaExceededError) return error
  return new YouTubeCallError((error as Error).message)
}

function createCollectionError(
  code: ChannelCollectionFailureCode,
  retryCount: number,
): ChannelCollectionError {
  return Object.assign(new ChannelCollectionError(`채널 수집 실패: ${code}`), { code, retryCount })
}

function staleBefore(now: Date): Date {
  return new Date(now.getTime() - COLLECTION_STALE_RUNNING_MS)
}

/** 수집 실패 → 저장해도 안전한 코드(원본 메시지·예외는 저장하지 않는다) */
function toCollectionFailureCode(error: unknown): ChannelCollectionFailureCode {
  if (error instanceof CollectionKeyMissingError) return 'api_key_missing'
  if (error instanceof RawLogSaveError) return 'raw_log_save_failed'
  if (error instanceof YouTubeQuotaExceededError) return 'quota_exceeded'
  if (error instanceof YouTubeCallError) return 'youtube_api_error'
  if (error instanceof DbWriteError) return 'db_write_failed'
  return 'unexpected'
}

/** 업로드 목록 한 채널 조회. 원본 저장 실패는 전체 중단이라 다시 던지고, 쿼터 초과·그 밖의 API 오류는 결과로 돌려준다 */
async function fetchRecentUploads(
  fetchList: () => Promise<FetchedList<YouTubePlaylistItem>>,
): Promise<UploadsOutcome> {
  try {
    return { fetched: await fetchList() }
  } catch (error) {
    // 저장 실패·본문 읽기 실패(RawLogIncompleteError는 RawLogSaveError 하위)는 전체 중단
    if (error instanceof RawLogSaveError) throw error
    if (error instanceof YouTubeQuotaExceededError) return { quotaStop: error.message }
    return { failure: (error as Error).message }
  }
}

function toHumanReview(row: HumanLabelRow): HumanReview {
  return {
    status: row.status,
    reasonCode: row.reasonCode,
    reasonText: row.reasonText,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.createdAt.toISOString(),
  }
}

function toVerdictReview(row: VerdictLabelRow): HumanVerdictReview {
  return { ...toHumanReview(row), status: row.status }
}

function countDecisions(decisions: readonly Decision[]): DecisionCounts {
  const counts = { pass: 0, review: 0, reject: 0 }
  for (const decision of decisions) counts[decision] += 1
  return counts
}

/**
 * 실패 기록용 안전한 분류. 원본 메시지·예외는 실행 행에 싣지 않는다.
 * 클라이언트는 쿼터 초과·원본 저장 실패 외의 API 오류(HTTP 오류·JSON 아님·네트워크)를 일반 오류로 던지므로,
 * YouTube 호출 단계의 그 밖의 오류는 youtube_api_error로 본다.
 */
function toFailureCode(error: unknown, stage: RunFailure['stage']): RunFailure['code'] {
  if (error instanceof RawLogSaveError) return 'raw_log_save_failed'
  if (error instanceof YouTubeQuotaExceededError) return 'quota_exceeded'
  if (error instanceof DbWriteError) return 'db_write_failed'
  if (stage === 'search' || stage === 'channels') return 'youtube_api_error'
  return 'unexpected'
}

function toIsoOrNull(value: Date | null): string | null {
  return value?.toISOString() ?? null
}

function toRawLogSummary(row: RawLogMetadata): RawLogSummary {
  return {
    id: row._id.toHexString(),
    resource: row.resource,
    status: row.status,
    ok: row.ok,
    fetchedAt: row.fetchedAt.toISOString(),
    expiresAt: new Date(
      row.fetchedAt.getTime() + RAW_LOG_TTL_SECONDS * MS_PER_SECOND,
    ).toISOString(),
    durationMs: row.durationMs,
    ...(row.bodyReadError === undefined ? {} : { bodyReadError: row.bodyReadError }),
  }
}
