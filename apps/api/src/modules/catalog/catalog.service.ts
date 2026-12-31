import type {
  AdminCategoryFilter,
  AdminFeaturedVideo,
  AdminJobFilter,
  AdminJobListResponse,
  AdminJobPageSize,
  AdminJobSort,
  AdminVideoCategory,
  AdminVideoCategoryListResponse,
  PublicVideoCategory,
  PublicVideoDetail,
  PublicVideoListResponse,
  UpdateAdminFeaturedVideoRequest,
  UpdateAdminVideoCategoryRequest,
} from '@aitube/contracts'
import { VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import {
  BadRequestException,
  type BeforeApplicationShutdown,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import type { YouTubeConfig } from '../../common/config/api-config.js'
import { YOUTUBE_CONFIG } from '../../common/config/api-config.module.js'
import type { DatabaseTransaction } from '../../common/database/database.module.js'
import { DbWriteError } from '../../common/database/db-write.js'
import {
  RawLogSaveError,
  YouTubeQuotaExceededError,
} from '../../common/youtube/youtube-list.client.js'
import { YouTubeRawLogRepository } from '../../common/youtube/youtube-raw-log.repository.js'
import {
  type LatestVideoSummary,
  PipelineJobListService,
  PipelineSummaryService,
  type SummarizedVideoClassification,
  type SummarizedVideoPosition,
} from '../pipeline/pipeline.service.js'
import {
  VIDEO_STATS_CLIENT_FACTORY,
  type VideoStatsClientFactory,
} from './client/youtube-video-stats.client.js'
import { toAdminJobListItems } from './domain/admin-job-list.js'
import {
  PUBLIC_VIDEO_PAGE_SIZE,
  type SummaryHeadlineSource,
  toPublicVideoDetail,
  toPublicVideoListPage,
} from './domain/public-video.js'
import { resolveVideoCategory } from './domain/video-category.js'
import {
  encodeAdminCategoryCursor,
  parseAdminCategoryCursor,
  parsePublicFeedCursor,
} from './domain/video-cursor.js'
import { splitVideoStatsBatches, VIDEO_STATS_INTERVAL_MS } from './domain/video-stats.js'
import { AdminJobListRepository } from './repository/admin-job-list.repository.js'
import { CategoryDecisionRepository } from './repository/category-decision.repository.js'
import {
  type FeaturedVideoRecord,
  FeaturedVideoRepository,
} from './repository/featured-video.repository.js'
import { PublicFeedRepository } from './repository/public-feed.repository.js'
import { PublicVideoIdsRepository } from './repository/public-video-ids.repository.js'
import { VideoStatsRepository } from './repository/video-stats.repository.js'

type CategoryDecision = Awaited<ReturnType<CategoryDecisionRepository['saveDecision']>>
type AdminCategoryMatch = { position: SummarizedVideoPosition; item: AdminVideoCategory }
type PublicVideoSummary = LatestVideoSummary & { category: PublicVideoCategory }

const ADMIN_CATEGORY_LIST_LIMIT = 50
const MAIN_VIDEO_CATEGORY: PublicVideoCategory = 'DEV'
const STATS_DB_RETRY_MS = 60_000

/**
 * 공개 카탈로그(무인증) 영상 피드·상세. 영상별 대표 요약은 pipeline(PipelineSummaryService)에서 읽고,
 * 공개 계약 필드만 옮겨 응답한다(domain/public-video.ts). 대표 요약이 없는 영상은 내보내지 않는다
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly summaries: PipelineSummaryService,
    private readonly featuredVideos: FeaturedVideoRepository,
    private readonly stats: VideoStatsRepository,
    private readonly categoryDecisions: CategoryDecisionRepository,
    private readonly publicFeed: PublicFeedRepository,
  ) {}

  async getVideoList(
    cursor: string | undefined,
    category = MAIN_VIDEO_CATEGORY,
  ): Promise<PublicVideoListResponse> {
    const after = cursor === undefined ? null : parsePublicFeedCursor(cursor, VIDEO_ID_PATTERN)
    if (cursor !== undefined && after === null) {
      throw new BadRequestException('cursor를 해석할 수 없습니다.')
    }
    const shouldIncludeFeatured = after === null && category === MAIN_VIDEO_CATEGORY
    const [rows, manual] = await Promise.all([
      this.publicFeed.listPublicFeed(category, after),
      shouldIncludeFeatured ? this.#findPublicFeaturedVideo() : null,
    ])
    const videoIds = rows.slice(0, PUBLIC_VIDEO_PAGE_SIZE).map(({ videoId }) => videoId)
    const videos = await this.summaries.findCollectedVideos(videoIds)
    const headlines = rows.map(({ publishedAt, ...row }) => {
      const video = videos.get(row.videoId)
      return {
        ...row,
        video: {
          title: video?.title ?? null,
          channelTitle: video?.channelTitle ?? null,
          publishedAt,
        },
      }
    })
    return toPublicVideoListPage(headlines, shouldIncludeFeatured, manual)
  }

  async getVideo(videoId: string): Promise<PublicVideoDetail> {
    const summary = await this.#findPublicVideoSummary(videoId)
    if (summary === null) throw new NotFoundException('공개할 수 없는 영상입니다.')
    const stats = await this.stats.findVideoStats([videoId])
    return toPublicVideoDetail(summary, stats.get(videoId))
  }

  /** 현재 지정과 영상 표시 정보(관리자 화면이 목록 쪽과 무관하게 카드를 그리게) */
  async getFeaturedVideo(): Promise<AdminFeaturedVideo | null> {
    const featured = await this.featuredVideos.findFeaturedVideo()
    if (featured === null) return null
    const videos = await this.summaries.findCollectedVideos([featured.videoId])
    return toAdminFeaturedVideo(featured, videos.get(featured.videoId) ?? null)
  }

  async updateFeaturedVideo(
    { videoId, reasonText }: UpdateAdminFeaturedVideoRequest,
    adminId: string,
  ): Promise<AdminFeaturedVideo> {
    const summary = await this.#findPublicVideoSummary(videoId)
    if (summary === null) throw new ConflictException('공개 피드에 표시할 수 없는 영상입니다.')
    const featured = await this.featuredVideos.saveFeaturedVideo({
      videoId,
      featuredBy: adminId,
      reasonText: reasonText ?? null,
    })
    if (featured === null) throw new ConflictException('다른 추천 지정 요청이 먼저 반영됐습니다.')
    return toAdminFeaturedVideo(featured, summary.video)
  }

  async deleteFeaturedVideo(adminId: string): Promise<void> {
    await this.featuredVideos.markFeaturedVideoAsUnfeatured(adminId)
  }

  async #findPublicVideoSummary(videoId: string): Promise<PublicVideoSummary | null> {
    const summary = await this.summaries.findLatestSummary(videoId)
    if (summary === null) return null

    const decisions = await this.categoryDecisions.listLatestDecisions([videoId])
    const { category } = resolveVideoCategory(
      decisions.get(videoId)?.category ?? null,
      summary.modelCategory,
    )
    if (category === null || category === 'UNCLASSIFIED') return null
    return { ...summary, category }
  }

  async #findPublicFeaturedVideo(): Promise<SummaryHeadlineSource | null> {
    const featured = await this.featuredVideos.findFeaturedVideo()
    if (featured === null) return null
    const latest = await this.#findPublicVideoSummary(featured.videoId)
    if (latest === null) return null
    const stats = await this.stats.findVideoStats([latest.videoId])
    return {
      videoId: latest.videoId,
      category: latest.category,
      createdAt: latest.createdAt,
      oneLine: latest.summary.oneLine,
      video: latest.video,
      stats: stats.get(latest.videoId),
    }
  }
}

@Injectable()
export class CatalogCategoryService {
  constructor(
    private readonly summaries: PipelineSummaryService,
    private readonly categoryDecisions: CategoryDecisionRepository,
  ) {}

  async getCategoryList(
    filter?: AdminCategoryFilter,
    cursor?: string,
  ): Promise<AdminVideoCategoryListResponse> {
    let after: SummarizedVideoPosition | null = parseAdminVideoCursor(cursor)
    const matches: AdminCategoryMatch[] = []
    const lookaheadLimit = ADMIN_CATEGORY_LIST_LIMIT + 1
    while (matches.length < lookaheadLimit) {
      const videos = await this.summaries.listSummarizedVideoClassifications(after, lookaheadLimit)
      const last = videos.at(-1)
      if (last === undefined) break
      const decisions = await this.categoryDecisions.listLatestDecisions(
        videos.map((video) => video.videoId),
      )
      const batchMatches = videos
        .map((video) => ({
          position: video,
          item: toAdminVideoCategory(video, decisions.get(video.videoId)),
        }))
        .filter(({ item }) => filter === undefined || (item.category ?? 'none') === filter)
      matches.push(...batchMatches.slice(0, lookaheadLimit - matches.length))
      if (videos.length < lookaheadLimit) break
      after = last
    }
    const page = matches.slice(0, ADMIN_CATEGORY_LIST_LIMIT)
    const boundary = page.at(-1)?.position
    return {
      items: page.map(({ item }) => item),
      nextCursor:
        matches.length > ADMIN_CATEGORY_LIST_LIMIT && boundary !== undefined
          ? encodeAdminCategoryCursor({
              summarizedAt: new Date(boundary.summarizedAt),
              videoId: boundary.videoId,
            })
          : null,
    }
  }

  async updateVideoCategory(
    videoId: string,
    { category }: UpdateAdminVideoCategoryRequest,
  ): Promise<AdminVideoCategory> {
    const video = await this.summaries.findSummarizedVideoClassification(videoId)
    if (video === null) throw new NotFoundException('요약이 없는 영상입니다.')
    const decision = await this.categoryDecisions.saveDecision({
      videoId,
      category,
      classificationRevisionId: video.classification?.id ?? null,
    })
    return toAdminVideoCategory(video, decision)
  }
}

/** 관리자 잡 목록 조회 조건(쿼리 검증 뒤) */
export interface AdminJobListRequest {
  status: AdminJobFilter
  sort: AdminJobSort
  size: AdminJobPageSize
  page: number
}

/**
 * 관리자 잡 목록(GET /admin/pipeline/jobs): 잡은 pipeline 소유지만 조회수·좋아요 정렬에 catalog 통계(video_stats)가 필요해
 * catalog가 조립한다(pipeline → catalog는 순환이라 금지, B-3). 정렬된 한 쪽의 videoId를 catalog가 고르고 그 영상들의 잡 행을
 * pipeline이 만든다
 */
/**
 * 공개 노출 조건(검색이 CatalogPublicVideoModule로 받는다). 공개 피드·상세와 같은 규칙(현재 승인 채널·대표 요약·공개 분류)의
 * 공개 영상 ID 목록을 실행해 내준다: 검색이 요청마다 한 번 읽어 두 후보 SQL에 배열 파라미터로 걸고 Top-N 전에 거른다
 */
@Injectable()
export class CatalogPublicVideoService {
  constructor(private readonly repository: PublicVideoIdsRepository) {}

  /** 지금 공개된 영상 ID(검색이 요청마다 한 번 읽어 후보 조회에 넘긴다) */
  findPublicVideoIds(): Promise<string[]> {
    return this.repository.findPublicVideoIds()
  }

  /** 지금 공개된 영상 수(일일 요약이 읽는다) */
  countPublicVideos(): Promise<number> {
    return this.repository.countPublicVideos()
  }
}

@Injectable()
export class AdminJobListService {
  constructor(
    private readonly repository: AdminJobListRepository,
    private readonly jobs: PipelineJobListService,
  ) {}

  async getJobList({
    status,
    sort,
    size,
    page,
  }: AdminJobListRequest): Promise<AdminJobListResponse> {
    const { entries, total } = await this.repository.listJobListPage(
      status,
      sort,
      (page - 1) * size,
      size,
    )
    const jobs = await this.jobs.listVideoJobs(entries.map((entry) => entry.videoId))
    return { items: toAdminJobListItems(entries, jobs), total, page, size }
  }
}

@Injectable()
export class CatalogStatsSchedulerService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  readonly #logger = new Logger(CatalogStatsSchedulerService.name)
  #timer: NodeJS.Timeout | undefined
  #inFlight: Promise<void> | undefined
  #isStopped = false

  constructor(
    private readonly stats: VideoStatsRepository,
    private readonly summaries: PipelineSummaryService,
    private readonly rawLog: YouTubeRawLogRepository,
    @Inject(YOUTUBE_CONFIG) private readonly youtube: YouTubeConfig,
    @Inject(VIDEO_STATS_CLIENT_FACTORY) private readonly createClient: VideoStatsClientFactory,
  ) {}

  onApplicationBootstrap(): void {
    this.#schedule(0)
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#isStopped = true
    clearTimeout(this.#timer)
    await this.#inFlight
  }

  runVideoStatsCycle(): Promise<number> {
    const { apiKey } = this.youtube
    if (apiKey === null) {
      this.#logger.warn('영상 통계 수집 건너뜀: YOUTUBE_API_KEY가 없습니다.')
      return Promise.resolve(VIDEO_STATS_INTERVAL_MS)
    }
    return this.stats.runDueVideoStatsRefresh((transaction) =>
      this.#refreshStats(transaction, apiKey),
    )
  }

  #schedule(delayMs: number): void {
    if (this.#isStopped) return
    this.#timer = setTimeout(() => {
      this.#inFlight = this.#runOnce().then((nextDelay) => {
        this.#inFlight = undefined
        this.#schedule(nextDelay)
      })
    }, delayMs)
  }

  async #runOnce(): Promise<number> {
    try {
      return await this.runVideoStatsCycle()
    } catch (error) {
      this.#logger.error(`영상 통계 수집 일정 확인 실패: ${formatStatsFailure(error)}`)
      return STATS_DB_RETRY_MS
    }
  }

  async #refreshStats(transaction: DatabaseTransaction, apiKey: string): Promise<boolean> {
    const videoIds = await this.summaries.listLatestSummaryVideoIds(transaction)
    if (videoIds.length === 0) return true

    const client = await this.#prepareStatsClient(apiKey)
    if (client === null) return false

    let hasSucceeded = true
    for (const [index, ids] of splitVideoStatsBatches(videoIds).entries()) {
      let shouldStop = false
      try {
        const batch = await client.fetchVideoStats(ids)
        await this.stats.saveVideoStatsBatch(transaction, batch)
      } catch (error) {
        hasSucceeded = false
        this.#logger.warn(`영상 통계 묶음 ${index + 1} 실패: ${formatStatsFailure(error)}`)
        shouldStop = error instanceof YouTubeQuotaExceededError || error instanceof RawLogSaveError
      }
      if (shouldStop) return false
    }
    return hasSucceeded
  }

  async #prepareStatsClient(apiKey: string): Promise<ReturnType<VideoStatsClientFactory> | null> {
    try {
      await this.rawLog.ensureIndexes()
      return this.createClient(apiKey, this.rawLog)
    } catch {
      this.#logger.warn(
        '영상 통계 수집 사전 점검 실패: MongoDB 원본 로그 또는 YouTube 키 설정을 확인하세요.',
      )
      return null
    }
  }
}

function formatStatsFailure(error: unknown): string {
  if (error instanceof DbWriteError) return error.message
  if (error instanceof YouTubeQuotaExceededError) return 'YouTube API 일일 쿼터 초과'
  if (error instanceof RawLogSaveError) return 'YouTube 응답 원본 저장 실패'
  return 'YouTube 통계 조회 실패'
}

function toAdminFeaturedVideo(
  featured: FeaturedVideoRecord,
  video: LatestVideoSummary['video'],
): AdminFeaturedVideo {
  return {
    ...featured,
    featuredAt: featured.featuredAt.toISOString(),
    title: video?.title ?? null,
    channelTitle: video?.channelTitle ?? null,
    thumbnailUrl: video?.thumbnailUrl ?? null,
  }
}

function parseAdminVideoCursor(cursor: string | undefined) {
  if (cursor === undefined) return null
  const after = parseAdminCategoryCursor(cursor, VIDEO_ID_PATTERN)
  if (after === null) throw new BadRequestException('cursor를 해석할 수 없습니다.')
  return after
}

function toAdminVideoCategory(
  video: SummarizedVideoClassification,
  decision: CategoryDecision | undefined,
): AdminVideoCategory {
  const classification = video.classification
  return {
    videoId: video.videoId,
    title: video.video?.title ?? null,
    channelTitle: video.video?.channelTitle ?? null,
    ...resolveVideoCategory(decision?.category ?? null, classification?.category ?? null),
    modelClassification:
      classification === null
        ? null
        : {
            category: classification.category,
            runnerUp: classification.runnerUp,
            reason: classification.reason,
            model: classification.model,
            promptVersion: classification.promptVersion,
            createdAt: classification.createdAt.toISOString(),
          },
    decidedAt: decision?.createdAt.toISOString() ?? null,
  }
}
