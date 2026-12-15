import type {
  ApprovedChannelListResponse,
  Decision,
  DiscoveryPreviewResponse,
  HumanReview,
  HumanReviewHistoryResponse,
  HumanReviewResult,
  HumanVerdictReview,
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
import type { YouTubeConfig } from '../../common/config/api-config.js'
import { YOUTUBE_CONFIG } from '../../common/config/api-config.module.js'
import { DbWriteError } from '../../common/database/db-write.js'
import type { YouTubePlaylistItem } from './client/youtube.types.js'
import {
  type FetchedList,
  RawLogSaveError,
  toRecentVideo,
  YOUTUBE_CLIENT_FACTORY,
  type YouTubeClientFactory,
  YouTubeQuotaExceededError,
} from './client/youtube-discovery.client.js'
import { evaluateChannel, RULE_VERSION } from './domain/channel-filter.js'
import {
  type HumanReviewInput,
  isSameHumanReview,
  normalizeHumanReview,
} from './domain/human-review.js'
import {
  type CollectedVideo,
  DiscoveryRepository,
  type RunFailure,
} from './repository/discovery.repository.js'
import {
  type HumanLabelRow,
  toChannelProfile,
  type VerdictLabelRow,
} from './repository/discovery-row.mapper.js'
import {
  RAW_LOG_TTL_SECONDS,
  type RawLogMetadata,
  RawLogReadError,
  YouTubeRawLogRepository,
} from './repository/youtube-raw-log.repository.js'

/** pipeline 대표 요약 읽기가 붙이는 수집 영상 정보(findCollectedVideos) */
export type { CollectedVideo }

export type DecisionCounts = Record<Decision, number>

export interface FetchChannelsResult {
  searchCount: number
  uniqueChannelCount: number
  evaluatedCount: number
  counts: DecisionCounts
  /** 실제로 쓴 행 수(더 최근 수집본이 있어 건너뛴 채널 제외) */
  written: number
  estimatedQuotaUnits: number
}

export interface UploadFailure {
  channelId: string
  reason: string
}

/** quotaExceeded로 중단했을 때: 메시지와 중단한 순번(1부터) */
export interface QuotaStop {
  message: string
  at: number
}

export interface FetchUploadsResult {
  targetCount: number
  succeeded: number
  failures: UploadFailure[]
  /** 실제로 쓴 영상 행 수 */
  videoCount: number
  calls: number
  quotaStop: QuotaStop | null
}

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

const QUERY =
  '"AI 개발"|"LLM 개발"|"인공지능"|"랭체인"|"AI 에이전트"|"클로드" -부업 -수익화 -음악 -Tamil -Hindi'
/** 쿼터 단가(units): search.list 100, channels.list 1 */
const SEARCH_QUOTA_UNITS = 100
const CHANNELS_QUOTA_UNITS = 1
const MS_PER_SECOND = 1000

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

  /** 현재 판정이 승인인 채널(최신 승인순): 승인일·승인자·승인 당시 사본(없으면 null)·현재 채널 정보 */
  async getApprovedChannelList(): Promise<ApprovedChannelListResponse> {
    const rows = await this.repository.listApprovedChannels()
    return {
      items: rows.map((row) => ({
        channelId: row.channelId,
        approvedAt: row.approvedAt.toISOString(),
        approvedBy: row.approvedBy,
        snapshot: row.snapshot,
        current: toChannelProfile(row.channel),
      })),
    }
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

  /**
   * search.list 1페이지 → 채널 ID 중복 제거 → channels.list 1배치 → 1차 필터 → channel_candidates upsert.
   * 사전 점검을 통과하면 첫 YouTube 요청 전에 discovery.runs 시작 행을 커밋한다(실패하면 API 호출 없음).
   * YouTube 호출·Mongo 원본 저장은 PG 트랜잭션 밖이고, 후보 저장과 성공 기록은 한 트랜잭션이다.
   * 실패하면 확인한 건수와 안전한 단계·코드를 별도로 기록하고 원래 오류를 그대로 던진다.
   */
  async fetchChannels(): Promise<FetchChannelsResult> {
    const apiKey = await this.#preflight()
    const runId = await this.repository.startRun(QUERY)
    const client = this.createClient(apiKey, this.rawLog)
    const failure: RunFailure = {
      stage: 'search',
      code: 'unexpected',
      searchCount: null,
      uniqueChannelCount: null,
      evaluatedCount: null,
    }
    try {
      const search = (await client.searchChannels(QUERY)).data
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
        ? fetched.data.items.map((channel) => ({
            ...evaluateChannel(channel),
            ruleVersion: RULE_VERSION,
            evaluatedAt: fetched.fetchedAt,
          }))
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
      }
    } catch (error) {
      await this.#recordFailure(runId, { ...failure, code: toFailureCode(error, failure.stage) })
      throw error
    }
  }

  /**
   * REJECT가 아니고 업로드 재생목록이 있는 채널마다 최근 업로드 10편(playlistItems.list, 1 unit)을 받아 upsert한다.
   * 채널마다 별도 트랜잭션이라 중단 전에 저장한 채널은 남는다.
   * 원본 저장 실패·DB 실패는 전체 중단, quotaExceeded는 그 채널에서 중단, 그 밖의 API 오류는 기록하고 계속한다.
   */
  async fetchUploads(): Promise<FetchUploadsResult> {
    // 사전 점검을 마친 뒤에만 클라이언트를 만든다
    const client = this.createClient(await this.#preflight(), this.rawLog)
    const targets = await this.repository.listUploadTargets()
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

/** 다른 기능(pipeline 요약 잡 입력·관리자 잡 목록·대표 요약 읽기)에 공개하는 수집 영상 조회(Postgres만) */
@Injectable()
export class DiscoveryVideoService {
  constructor(private readonly repository: DiscoveryRepository) {}

  /** 수집한 영상의 제목. 수집하지 않은 영상(수동 제출 등)이면 null */
  findVideoTitle(videoId: string): Promise<string | null> {
    return this.repository.findVideoTitle(videoId)
  }

  /** 수집한 영상들의 제목(영상 ID → 제목, pipeline 관리자 잡 목록). 수집하지 않은 영상은 빠진다 */
  findVideoTitles(videoIds: readonly string[]): Promise<Map<string, string>> {
    return this.repository.findVideoTitles(videoIds)
  }

  /** 수집한 영상들의 제목·채널 이름·게시 시각(영상 ID → 정보, pipeline 대표 요약 읽기). 수집하지 않은 영상은 빠진다 */
  findCollectedVideos(videoIds: readonly string[]): Promise<Map<string, CollectedVideo>> {
    return this.repository.findCollectedVideos(videoIds)
  }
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
