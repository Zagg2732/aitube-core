// 발굴 가공 데이터(discovery.channel_candidates·channel_videos), 수집 실행 기록(discovery.runs),
// 관리자 판정 이력(discovery.human_labels, INSERT만) Postgres 리포지토리.
import type {
  ChannelCollectionStatus,
  ChannelProfile,
  Decision,
  HumanReviewStatus,
  RecentVideo,
} from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import {
  type AnyColumn,
  and,
  asc,
  count,
  desc,
  eq,
  getTableName,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite, pgErrorCode } from '../../../common/database/db-write.js'
import { COLLECTION_DELAY_MS } from '../domain/channel-collection.js'
import type { ChannelInput } from '../domain/channel-filter.js'
import type { NormalizedHumanReview } from '../domain/human-review.js'
import {
  channelCandidates,
  channelCollections,
  channelVideos,
  collectedVideos,
  collectionSchedules,
  humanLabels,
  type RunFailureCode,
  type RunFailureStage,
  type RunSearchParams,
  runs,
} from '../schema/discovery.schema.js'
import {
  type ChannelRow,
  type EvaluatedChannel,
  type HumanLabelRow,
  toChannelInput,
  toChannelProfile,
  toChannelValues,
  toCollectionStatus,
  toCurrentVerdict,
  toVideoValues,
  type VerdictLabelRow,
  type VideoRow,
} from './discovery-row.mapper.js'

export interface DiscoveryPreviewData {
  /** 전체 채널. REJECT 채널의 recentVideos는 조회하지 않아 항상 빈 배열 */
  channels: (ChannelRow & {
    recentVideos: VideoRow[]
    /** 현재 판정. 기록이 없거나 최신이 심사 초기화면 null */
    humanReview: VerdictLabelRow | null
    humanReviewCount: number
  })[]
  summary: { total: number; pass: number; review: number; reject: number }
}

/** 현재 판정이 승인인 채널: 그 승인 기록, 현재 후보 행, 그 승인의 수집 예약 상태와 채널에서 수집한 영상 ID */
export interface ApprovedChannelRow {
  channelId: string
  approvedAt: Date
  approvedBy: string
  snapshot: ChannelProfile | null
  channel: ChannelRow
  /** 수집 예약 도입 전 승인이면 null */
  collection: ChannelCollectionStatus | null
  collectedVideoIds: string[]
}

export interface VideoText {
  title: string
  description: string
}

/** 수집한 영상의 표시 정보 */
export interface CollectedVideo {
  title: string
  channelTitle: string
  thumbnailUrl: string | null
  publishedAt: Date | null
}

/** 후보 저장 결과(DB 쓰기 결과 기준). written = inserted + updated */
export interface CandidateWriteCounts {
  /** 이 트랜잭션이 실제로 삽입한 행 */
  inserted: number
  /** 저장된 수집 시각이 같거나 이전이라 갱신한 기존 행 */
  updated: number
  /** 저장된 행이 더 최근 수집본이라 갱신하지 않은 행 */
  skipped: number
}

/** 성공 시점에 확인된 실행 집계(후보 저장 건수는 리포지토리가 쓰기 결과로 채운다) */
export interface RunSuccessSummary {
  searchCount: number
  uniqueChannelCount: number
  evaluatedCount: number
  estimatedQuotaUnits: number
}

/** 실패 기록: 안전한 단계·코드와 실패 전까지 확인한 건수(모르면 null) */
export interface RunFailure {
  stage: RunFailureStage
  code: RunFailureCode
  searchCount: number | null
  uniqueChannelCount: number | null
  evaluatedCount: number | null
}

/** 저장할 관리자 판정 1건(정규화된 판정 + 채널·요청 키·서버가 정한 관리자) */
export interface HumanLabelInput extends NormalizedHumanReview {
  channelId: string
  requestKey: string
  reviewedBy: string
}

/**
 * 판정 추가 결과. inserted = 이번에 새로 쓴 행, existing = 같은 requestKey로 이미 있던 행(내용 비교는 서비스가 한다),
 * candidate_missing = 후보 채널이 없음.
 */
export type HumanLabelSaveResult =
  | { kind: 'inserted' | 'existing'; row: HumanLabelRow }
  | { kind: 'candidate_missing' }

/** 재평가 대상 1건: 필터 입력 + 현재 판정 + 읽은 시점의 버전(last_fetched_at) */
export interface StoredChannelInput {
  input: ChannelInput
  decision: Decision
  lastFetchedAt: Date
}

export interface UploadTarget {
  channelId: string
  playlistId: string
}

/** 재평가 판정 1건과 읽은 시점의 버전(last_fetched_at) */
export interface EvaluationUpdate {
  channel: EvaluatedChannel
  lastFetchedAt: Date
}

export interface EvaluationUpdateResult {
  updatedIds: string[]
  skipped: number
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

type CollectedVideoRow = CollectedVideo & { videoId: string }

const RECENT_VIDEO_LIMIT = 10

@Injectable()
export class DiscoveryRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 사전 점검: 접속과 discovery 마이그레이션 적용 여부를 확인한다(행은 읽지 않음).
   * 수집 명령이 YouTube 쿼터를 쓰기 전에 호출한다. 실패하면 오류 코드만 담은 메시지로 던진다(SQL·접속 정보 없음).
   */
  async checkReady(): Promise<void> {
    try {
      await this.#db.execute(sql`SELECT 1 FROM ${channelCandidates} LIMIT 0`)
    } catch (error) {
      throw new Error(
        `Postgres 사전 점검 실패(코드 ${pgErrorCode(error)}): DATABASE_URL 접속과 npm run db:migrate 적용 여부를 확인하세요.`,
      )
    }
  }

  /** 수동 discovery:fetch 실행 시작 행을 커밋하고 실행 ID를 돌려준다. 첫 YouTube 요청 전에 호출한다. */
  startRun(query: string, searchParams?: RunSearchParams): Promise<string> {
    return dbWrite(getTableName(runs), '시작 기록', async () => {
      const [row] = await this.#db
        .insert(runs)
        .values({ query, searchParams })
        .returning({ id: runs.id })
      return row.id
    })
  }

  /**
   * 후보 저장과 실행 성공(종료 시각·최종 집계)을 한 트랜잭션으로 기록한다. 둘 중 하나라도 실패하면 둘 다 롤백된다.
   * 빈 검색(channels 0건)도 성공 행을 남긴다. 실행 행이 started가 아니면 P0002로 실패한다.
   */
  saveFetchResult(
    runId: string,
    channels: readonly EvaluatedChannel[],
    fetchedAt: Date | null,
    summary: RunSuccessSummary,
  ): Promise<CandidateWriteCounts> {
    return dbWrite(getTableName(runs), '성공 기록', () =>
      this.#db.transaction(async (tx) => {
        const counts =
          fetchedAt === null
            ? { inserted: 0, updated: 0, skipped: 0 }
            : await this.#writeCandidates(tx, channels, fetchedAt)
        const rows = await tx
          .update(runs)
          .set({
            status: 'succeeded',
            finishedAt: sql`NOW()`,
            ...summary,
            insertedCount: counts.inserted,
            updatedCount: counts.updated,
            skippedCount: counts.skipped,
          })
          .where(and(eq(runs.id, runId), eq(runs.status, 'started')))
          .returning({ id: runs.id })
        if (rows.length !== 1) throw createRunNotStartedError()
        return counts
      }),
    )
  }

  /** 트랜잭션 밖에서 실패 종료를 기록한다. 후보·성공 집계는 이미 롤백된 뒤라 저장 건수는 null로 둔다. */
  failRun(runId: string, failure: RunFailure): Promise<void> {
    return dbWrite(getTableName(runs), '실패 기록', async () => {
      const { stage, code, ...counts } = failure
      const rows = await this.#db
        .update(runs)
        .set({
          status: 'failed',
          finishedAt: sql`NOW()`,
          failureStage: stage,
          failureCode: code,
          ...counts,
        })
        .where(and(eq(runs.id, runId), eq(runs.status, 'started')))
        .returning({ id: runs.id })
      if (rows.length !== 1) throw createRunNotStartedError()
    })
  }

  /**
   * playlistItems 결과를 upsert한다(키 video_id). 제목·설명·썸네일·게시일과
   * last_fetched_at = fetchedAt(그 응답의 Mongo 원본 fetchedAt)을 덮어쓴다. 더 최근 응답으로 저장된 행은 덮지 않고,
   * 최근 10편에서 밀려난 행은 지우지 않는다. 반환값은 실제로 쓴 행 수.
   */
  upsertVideos(
    channelId: string,
    videos: readonly RecentVideo[],
    fetchedAt: Date,
  ): Promise<number> {
    return dbWrite(getTableName(channelVideos), 'upsert', async () => {
      let written = 0
      await this.#db.transaction(async (tx) => {
        for (const video of videos) {
          const changes = { ...toVideoValues(video), lastFetchedAt: fetchedAt }
          const rows = await tx
            .insert(channelVideos)
            .values({ videoId: video.videoId, channelId, ...changes })
            .onConflictDoUpdate({
              target: channelVideos.videoId,
              set: changes,
              setWhere: lte(channelVideos.lastFetchedAt, fetchedAt),
            })
            .returning({ videoId: channelVideos.videoId })
          written += rows.length
        }
      })
      return written
    })
  }

  /**
   * 최근 업로드를 수집할 채널: 1차 REJECT가 아니고 업로드 재생목록이 있으며, 최신 관리자 판정이 승인·거절이 아닌 채널
   * (미검토·보류·심사 초기화)
   */
  async listUploadTargets(shouldSkipChannelsWithVideos = false): Promise<UploadTarget[]> {
    const missingVideos = shouldSkipChannelsWithVideos
      ? notExists(
          this.#db
            .select({ videoId: channelVideos.videoId })
            .from(channelVideos)
            .where(eq(channelVideos.channelId, channelCandidates.channelId)),
        )
      : undefined
    const rows = await this.#db
      .select({
        channelId: channelCandidates.channelId,
        playlistId: channelCandidates.uploadsPlaylistId,
      })
      .from(channelCandidates)
      .where(
        and(
          ne(channelCandidates.decision, 'reject'),
          isNotNull(channelCandidates.uploadsPlaylistId),
          // 관리자 판정이 승인·거절이면 판정이 끝나 최근 영상이 더 필요 없다.
          sql`COALESCE(${selectLatestLabelStatus(channelCandidates.channelId)}, 'none') NOT IN ('approved', 'rejected')`,
          missingVideos,
        ),
      )
      .orderBy(channelCandidates.channelId)
    return rows.flatMap(({ channelId, playlistId }) =>
      playlistId ? [{ channelId, playlistId }] : [],
    )
  }

  /**
   * 프리뷰: 전체 채널(먼저 발견한 순 역순) + 채널별 최신 10편 + decision별 집계.
   * 세 조회는 READ ONLY + REPEATABLE READ 트랜잭션 하나에서 같은 스냅샷으로 읽는다(중간 커밋이 섞이지 않음).
   * 최신 10편은 LATERAL + LIMIT로 채널마다 (channel_id, published_at desc nulls last) 인덱스를 탄다.
   */
  loadPreview(): Promise<DiscoveryPreviewData> {
    return this.#db.transaction(
      async (tx) => {
        const channels = await tx
          .select()
          .from(channelCandidates)
          .orderBy(sql`${channelCandidates.firstSeenAt} DESC`, channelCandidates.channelId)

        const recent = tx
          .select()
          .from(channelVideos)
          .where(eq(channelVideos.channelId, channelCandidates.channelId))
          .orderBy(sql`${channelVideos.publishedAt} DESC NULLS LAST`, channelVideos.videoId)
          .limit(RECENT_VIDEO_LIMIT)
          .as('recent')
        const videos = await tx
          .select({
            videoId: recent.videoId,
            channelId: recent.channelId,
            title: recent.title,
            description: recent.description,
            publishedAt: recent.publishedAt,
            thumbnailUrl: recent.thumbnailUrl,
            lastFetchedAt: recent.lastFetchedAt,
          })
          .from(channelCandidates)
          .innerJoinLateral(recent, sql`TRUE`)
          .where(ne(channelCandidates.decision, 'reject'))
          .orderBy(sql`${recent.publishedAt} DESC NULLS LAST`, recent.videoId)

        const byChannel = new Map<string, VideoRow[]>()
        for (const video of videos) {
          byChannel.set(video.channelId, [...(byChannel.get(video.channelId) ?? []), video])
        }

        // 채널별 최신 관리자 판정을 한 번에 읽는다(N+1 없음). 정렬은 human_labels_channel_latest_idx와 같다
        const latestReviews = await tx
          .selectDistinctOn([humanLabels.channelId])
          .from(humanLabels)
          .orderBy(humanLabels.channelId, desc(humanLabels.createdAt), desc(humanLabels.id))
        const reviewByChannel = new Map(latestReviews.map((row) => [row.channelId, row]))
        // 채널별 이력 건수도 한 번의 집계로 읽는다(N+1 없음)
        const reviewCounts = await tx
          .select({ channelId: humanLabels.channelId, count: count() })
          .from(humanLabels)
          .groupBy(humanLabels.channelId)
        const reviewCountByChannel = new Map(reviewCounts.map((row) => [row.channelId, row.count]))

        const counts = await tx
          .select({ decision: channelCandidates.decision, count: count() })
          .from(channelCandidates)
          .groupBy(channelCandidates.decision)
        const summary = { total: 0, pass: 0, review: 0, reject: 0 }
        for (const row of counts) {
          summary[row.decision] = row.count
          summary.total += row.count
        }

        return {
          channels: channels.map((channel) => ({
            ...channel,
            recentVideos: byChannel.get(channel.channelId) ?? [],
            humanReview: toCurrentVerdict(reviewByChannel.get(channel.channelId)),
            humanReviewCount: reviewCountByChannel.get(channel.channelId) ?? 0,
          })),
          summary,
        }
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }

  /**
   * 영상 ID 열(videoId)의 채널 최신 판정이 승인일 때만 참인 조건. 채널은 승인 채널 수집 영상의 채널이 먼저이고, 없으면 심사용
   * 최근 업로드의 채널이다. 채널을 모르는 영상(수동 제출 등)과 최신이 보류·거절·심사 초기화인 채널은 참이 아니다
   */
  buildApprovedChannelVideoCondition(videoId: AnyColumn): SQL {
    const channelId = sql`COALESCE(
      (SELECT ${collectedVideos.channelId} FROM ${collectedVideos} WHERE ${collectedVideos.videoId} = ${videoId}),
      (SELECT ${channelVideos.channelId} FROM ${channelVideos} WHERE ${channelVideos.videoId} = ${videoId})
    )`
    return sql`${selectLatestLabelStatus(channelId)} = 'approved'`
  }

  buildVideoPublishedAtExpression(videoId: AnyColumn): SQL<Date | null> {
    return sql<Date | null>`COALESCE(
      (SELECT ${collectedVideos.publishedAt} FROM ${collectedVideos} WHERE ${collectedVideos.videoId} = ${videoId}),
      (SELECT ${channelVideos.publishedAt} FROM ${channelVideos} WHERE ${channelVideos.videoId} = ${videoId})
    )`.mapWith(collectedVideos.publishedAt)
  }

  /** 승인 채널 수집 때 받은 수집 시점 통계 서브쿼리(조회수를 받은 영상만). fetchedAt은 그 응답 시각 */
  buildCollectedVideoStats() {
    return this.#db
      .select({
        videoId: collectedVideos.videoId,
        viewCount: collectedVideos.viewCount,
        likeCount: collectedVideos.likeCount,
        fetchedAt: collectedVideos.statsFetchedAt,
      })
      .from(collectedVideos)
      .where(isNotNull(collectedVideos.viewCount))
      .as('collected_video_stats')
  }

  /** 수집한 영상(승인 채널 수집 또는 심사용 최근 업로드)의 제목. 수집하지 않은 영상이면 null */
  async findVideoTitle(videoId: string): Promise<string | null> {
    const videos = await this.findCollectedVideos([videoId])
    return videos.get(videoId)?.title ?? null
  }

  /** 분류용 원본 제목·설명은 승인 채널 수집 값을 우선한다. */
  async findVideoText(videoId: string): Promise<VideoText | null> {
    return dbWrite(getTableName(channelVideos), '영상 제목·설명 조회', async () => {
      const [collected] = await this.#db
        .select({ title: collectedVideos.title, description: collectedVideos.description })
        .from(collectedVideos)
        .where(eq(collectedVideos.videoId, videoId))
      if (collected) return collected

      const [screened] = await this.#db
        .select({ title: channelVideos.title, description: channelVideos.description })
        .from(channelVideos)
        .where(eq(channelVideos.videoId, videoId))
      return screened ?? null
    })
  }

  /**
   * 수집한 영상의 표시 정보를 읽는다. 수집하지 않은 영상은 빠진다.
   * 승인 채널 수집(collected_videos)과 심사용 최근 업로드(channel_videos)를 모두 보고, 둘 다 있으면 승인 채널 수집 값을 쓴다
   */
  async findCollectedVideos(videoIds: readonly string[]): Promise<Map<string, CollectedVideo>> {
    const [screened, collected] = await dbWrite(getTableName(channelVideos), '영상 정보 조회', () =>
      Promise.all([
        this.#db
          .select({
            videoId: channelVideos.videoId,
            title: channelVideos.title,
            channelTitle: channelCandidates.title,
            thumbnailUrl: channelVideos.thumbnailUrl,
            publishedAt: channelVideos.publishedAt,
          })
          .from(channelVideos)
          .innerJoin(channelCandidates, eq(channelCandidates.channelId, channelVideos.channelId))
          .where(inArray(channelVideos.videoId, videoIds)),
        this.#db
          .select({
            videoId: collectedVideos.videoId,
            title: collectedVideos.title,
            channelTitle: channelCandidates.title,
            thumbnailUrl: collectedVideos.thumbnailUrl,
            publishedAt: collectedVideos.publishedAt,
          })
          .from(collectedVideos)
          .innerJoin(channelCandidates, eq(channelCandidates.channelId, collectedVideos.channelId))
          .where(inArray(collectedVideos.videoId, videoIds)),
      ]),
    )
    return new Map(
      [...screened, ...collected].map(({ videoId, ...video }: CollectedVideoRow) => [
        videoId,
        video,
      ]),
    )
  }

  /**
   * 채널의 관리자 판정 이력을 최신순(created_at desc, id desc)으로 최대 limit건 읽는다.
   * 후보 채널이 없으면 null(이력 0건과 구분). 한 읽기 트랜잭션에서 후보 확인과 이력을 함께 읽는다.
   */
  listHumanLabels(channelId: string, limit: number): Promise<HumanLabelRow[] | null> {
    return this.#db.transaction(
      async (tx) => {
        const [candidate] = await tx
          .select({ channelId: channelCandidates.channelId })
          .from(channelCandidates)
          .where(eq(channelCandidates.channelId, channelId))
        if (!candidate) return null
        return tx
          .select()
          .from(humanLabels)
          .where(eq(humanLabels.channelId, channelId))
          .orderBy(desc(humanLabels.createdAt), desc(humanLabels.id))
          .limit(limit)
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }

  async listApprovedChannelIds(): Promise<string[]> {
    const rows = await this.#db
      .select({ channelId: channelCandidates.channelId })
      .from(channelCandidates)
      .where(sql`${selectLatestLabelStatus(channelCandidates.channelId)} = 'approved'`)
      .orderBy(channelCandidates.channelId)
    return rows.map((row) => row.channelId)
  }

  /**
   * 현재 판정이 승인인 채널(최신 기록이 approved)을 최신 승인순(created_at desc, id desc)으로 읽는다.
   * 승인일·승인자·사본은 그 최신 승인 기록의 값이다(재승인이면 마지막 승인). 수집 상태는 그 승인 아래 마지막 수집 실행
   * (없으면 그 승인의 예약)이고, 수집 영상 ID는 채널의 모든 수집 영상이다. 조회들은 같은 스냅샷(REPEATABLE READ)에서 읽는다.
   */
  listApprovedChannels(): Promise<ApprovedChannelRow[]> {
    return this.#db.transaction(
      async (tx) => {
        const latest = tx
          .selectDistinctOn([humanLabels.channelId])
          .from(humanLabels)
          .orderBy(humanLabels.channelId, desc(humanLabels.createdAt), desc(humanLabels.id))
          .as('latest')
        const rows = await tx
          .select({
            channelId: latest.channelId,
            approvedAt: latest.createdAt,
            approvedBy: latest.reviewedBy,
            snapshot: latest.channelSnapshot,
            channel: channelCandidates,
            approvalLabelId: latest.id,
          })
          .from(latest)
          .innerJoin(channelCandidates, eq(channelCandidates.channelId, latest.channelId))
          .where(eq(latest.status, 'approved'))
          .orderBy(desc(latest.createdAt), desc(latest.id))
        if (rows.length === 0) return []
        const channelIds = rows.map((row) => row.channelId)
        const labelIds = rows.map((row) => row.approvalLabelId)
        const runs = await tx
          .selectDistinctOn([channelCollections.approvalLabelId], {
            approvalLabelId: channelCollections.approvalLabelId,
            state: channelCollections.state,
            reason: channelCollections.reason,
            startedAt: channelCollections.startedAt,
            finishedAt: channelCollections.finishedAt,
            retryCount: channelCollections.retryCount,
            failureCode: channelCollections.failureCode,
            videoCount: channelCollections.videoCount,
          })
          .from(channelCollections)
          .where(inArray(channelCollections.approvalLabelId, labelIds))
          .orderBy(channelCollections.approvalLabelId, desc(channelCollections.id))
        const schedules = await tx
          .select({
            approvalLabelId: collectionSchedules.approvalLabelId,
            state: collectionSchedules.state,
            runAt: collectionSchedules.runAt,
            finishedAt: collectionSchedules.finishedAt,
          })
          .from(collectionSchedules)
          .where(inArray(collectionSchedules.approvalLabelId, labelIds))
        const videos = await tx
          .select({ channelId: collectedVideos.channelId, videoId: collectedVideos.videoId })
          .from(collectedVideos)
          .where(inArray(collectedVideos.channelId, channelIds))
          .orderBy(asc(collectedVideos.videoId))
        const videoIdsByChannel = new Map<string, string[]>()
        for (const video of videos) {
          const ids = videoIdsByChannel.get(video.channelId) ?? []
          videoIdsByChannel.set(video.channelId, [...ids, video.videoId])
        }
        const runByLabel = new Map(runs.map((run) => [run.approvalLabelId, run]))
        const scheduleByLabel = new Map(
          schedules.map((schedule) => [schedule.approvalLabelId, schedule]),
        )
        return rows.map(({ approvalLabelId, ...row }) => ({
          ...row,
          collection: toCollectionStatus(
            runByLabel.get(approvalLabelId) ?? null,
            scheduleByLabel.get(approvalLabelId) ?? null,
          ),
          collectedVideoIds: videoIdsByChannel.get(row.channelId) ?? [],
        }))
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }

  /**
   * 관리자 판정 1건을 이력에 추가한다(기존 행은 고치지 않음). requestKey가 이미 있으면 새 행 없이 그 행을 돌려준다.
   * 승인은 그 시점 후보 행의 채널 정보를 사본(channel_snapshot)으로 함께 쓴다.
   * 동시 요청은 UNIQUE(request_key)가 정리한다: 늦은 쪽은 ON CONFLICT DO NOTHING 뒤 커밋된 행을 읽는다.
   * 새 기록은 같은 트랜잭션에서 영상 수집 예약도 바꾼다(recordCollectionChange).
   */
  addHumanLabel(input: HumanLabelInput): Promise<HumanLabelSaveResult> {
    return dbWrite(getTableName(humanLabels), '추가', () =>
      this.#db.transaction(async (tx) => {
        const candidate = await lockCandidate(tx, input.channelId)
        if (!candidate) return { kind: 'candidate_missing' } as const
        const [inserted] = await insertHumanLabel(tx, candidate, input)
          .onConflictDoNothing({ target: humanLabels.requestKey })
          .returning()
        if (inserted) {
          await recordCollectionChange(tx, inserted)
          return { kind: 'inserted', row: inserted } as const
        }
        const [existing] = await tx
          .select()
          .from(humanLabels)
          .where(eq(humanLabels.requestKey, input.requestKey))
        if (!existing) throw new Error('충돌한 requestKey 행을 읽지 못함')
        return { kind: 'existing', row: existing } as const
      }),
    )
  }

  saveManualApproval(
    channel: EvaluatedChannel,
    input: Omit<HumanLabelInput, 'channelId'> & { status: 'approved' },
    shouldConfirmRejected: boolean,
  ): Promise<'approved' | 'already_approved' | 'previously_rejected'> {
    const { channelId } = channel
    return dbWrite(getTableName(humanLabels), '직접 추가', () =>
      this.#db.transaction(async (tx) => {
        await this.#writeCandidates(tx, [channel], channel.evaluatedAt)
        const candidate = await lockCandidate(tx, channelId)
        const [latest] = await tx
          .select({ status: humanLabels.status })
          .from(humanLabels)
          .where(eq(humanLabels.channelId, channelId))
          .orderBy(desc(humanLabels.createdAt), desc(humanLabels.id))
          .limit(1)
        if (latest?.status === 'approved') return 'already_approved'
        if (latest?.status === 'rejected' && !shouldConfirmRejected) return 'previously_rejected'

        const [label] = await insertHumanLabel(tx, candidate, { ...input, channelId }).returning()
        await recordCollectionChange(tx, label)
        return 'approved'
      }),
    )
  }

  /** 재평가용: 저장된 입력값을 필터 입력(ChannelInput) 모양으로 되돌려 현재 판정·버전과 함께 돌려준다. */
  async listForReevaluation(): Promise<StoredChannelInput[]> {
    const rows = await this.#db
      .select()
      .from(channelCandidates)
      .orderBy(channelCandidates.channelId)
    return rows.map((row) => ({
      input: toChannelInput(row),
      decision: row.decision,
      lastFetchedAt: row.lastFetchedAt,
    }))
  }

  /**
   * 재평가 결과로 판정만 갱신한다. 입력값과 last_fetched_at은 건드리지 않는다.
   * 읽은 뒤 수집이 끼어들어 last_fetched_at이 바뀐 채널은 예전 입력의 판정이므로 건너뛴다.
   * 실제로 갱신한 channel_id 목록과 건너뛴 수를 돌려준다.
   * (updated_at은 DB now()라 마이크로초까지 있어 JS Date로 비교할 수 없다. last_fetched_at은 JS Date에서 온 값)
   */
  updateEvaluations(items: readonly EvaluationUpdate[]): Promise<EvaluationUpdateResult> {
    return dbWrite(getTableName(channelCandidates), '판정 갱신', async () => {
      const updatedIds: string[] = []
      await this.#db.transaction(async (tx) => {
        for (const { channel, lastFetchedAt } of items) {
          const rows = await tx
            .update(channelCandidates)
            .set({
              decision: channel.decision,
              reasons: channel.reasons,
              signals: channel.signals,
              ruleVersion: channel.ruleVersion,
              evaluatedAt: channel.evaluatedAt,
              updatedAt: sql`NOW()`,
            })
            .where(
              and(
                eq(channelCandidates.channelId, channel.channelId),
                eq(channelCandidates.lastFetchedAt, lastFetchedAt),
              ),
            )
            .returning({ channelId: channelCandidates.channelId })
          for (const { channelId } of rows) updatedIds.push(channelId)
        }
      })
      return { updatedIds, skipped: items.length - updatedIds.length }
    })
  }

  /**
   * 후보를 channel_id 순으로 쓰고 DB 쓰기 결과로 신규·갱신·건너뜀을 센다(사전 SELECT·시스템 컬럼에 의존하지 않음).
   * 1) INSERT … ON CONFLICT DO NOTHING이 행을 돌려주면 이 트랜잭션이 삽입한 신규다. 동시 실행이 같은 채널을 넣는 중이면
   *    고유 제약 확인이 그 트랜잭션의 종료를 기다리므로, 같은 채널을 두 실행이 모두 신규로 셀 수 없다.
   * 2) 충돌이면 last_fetched_at <= fetchedAt인 행만 UPDATE한다(입력값·판정·last_fetched_at 덮어씀, first_seen_at 유지).
   *    갱신되면 기존 갱신, 아니면 더 최근 수집본이 있어 건너뜀이다(후보 행은 지우지 않는다).
   * channel_id 순서로 쓰는 것은 동시 실행끼리 행 잠금을 같은 순서로 잡아 교착을 피하기 위해서다.
   */
  async #writeCandidates(
    tx: Transaction,
    channels: readonly EvaluatedChannel[],
    fetchedAt: Date,
  ): Promise<CandidateWriteCounts> {
    const counts = { inserted: 0, updated: 0, skipped: 0 }
    const rows = channels.map(toChannelValues).sort(compareChannelId)
    for (const { channelId, ...values } of rows) {
      const changes = { ...values, lastFetchedAt: fetchedAt, updatedAt: sql`NOW()` }
      const inserted = await tx
        .insert(channelCandidates)
        .values({ channelId, ...changes })
        .onConflictDoNothing({ target: channelCandidates.channelId })
        .returning({ channelId: channelCandidates.channelId })
      if (inserted.length > 0) {
        counts.inserted += 1
        continue
      }
      const updated = await tx
        .update(channelCandidates)
        .set(changes)
        .where(
          and(
            eq(channelCandidates.channelId, channelId),
            lte(channelCandidates.lastFetchedAt, fetchedAt),
          ),
        )
        .returning({ channelId: channelCandidates.channelId })
      if (updated.length > 0) counts.updated += 1
      else counts.skipped += 1
    }
    return counts
  }
}

function lockCandidate(tx: Transaction, channelId: string): Promise<ChannelRow> {
  // 일반 판정과 직접 추가가 최신 상태를 바꾸는 동안 같은 채널의 쓰기를 직렬화한다.
  return tx
    .select()
    .from(channelCandidates)
    .where(eq(channelCandidates.channelId, channelId))
    .for('no key update')
    .then(([candidate]) => candidate)
}

function insertHumanLabel(tx: Transaction, candidate: ChannelRow, input: HumanLabelInput) {
  return tx.insert(humanLabels).values({
    ...input,
    channelSnapshot: input.status === 'approved' ? toChannelProfile(candidate) : null,
    // 잠금 대기 전에 시작한 트랜잭션도 실제 판정 순서대로 정렬한다.
    createdAt: sql`STATEMENT_TIMESTAMP()`,
  })
}

/**
 * 판정 기록에 따른 수집 변경. 어떤 판정이든 채널의 실행 전 승인 예약은 skipped로 끝낸다(최신 승인의 예약만 남는다).
 * 승인은 판정 시각 + COLLECTION_DELAY_MS에 채널 수집을 부를 예약을 만든다. 승인이 아닌 판정(보류·거절·초기화)은
 * 채널 수집 실행 중 처리 대기 중인 표시가 없는 것(표시 없음·이미 처리함)에 취소 시각을 새로 쓴다(대기 잡 취소는 ROLE=jobs 예약 실행기가 이 표시를 보고 한다).
 */
async function recordCollectionChange(tx: Transaction, label: HumanLabelRow): Promise<void> {
  await tx
    .update(collectionSchedules)
    .set({ state: 'skipped', finishedAt: label.createdAt })
    .where(
      and(
        eq(collectionSchedules.channelId, label.channelId),
        eq(collectionSchedules.state, 'scheduled'),
      ),
    )
  if (label.status === 'approved') {
    await tx.insert(collectionSchedules).values({
      channelId: label.channelId,
      approvalLabelId: label.id,
      runAt: new Date(label.createdAt.getTime() + COLLECTION_DELAY_MS),
      // JS Date를 거치면 Postgres 판정 시각의 마이크로초가 잘린다.
      createdAt: sql`(SELECT ${humanLabels.createdAt} FROM ${humanLabels} WHERE ${humanLabels.id} = ${label.id})`,
    })
    return
  }
  // 이미 처리한 표시(그사이 재승인돼 취소 없이 처리됨)도 다시 표시해야 재거절 때 대기 잡이 취소된다
  await tx
    .update(channelCollections)
    .set({ revokedAt: label.createdAt, revocationHandledAt: null })
    .where(
      and(
        eq(channelCollections.channelId, label.channelId),
        or(isNull(channelCollections.revokedAt), isNotNull(channelCollections.revocationHandledAt)),
      ),
    )
}

/**
 * 채널 ID 식의 최신 관리자 판정 상태(기록이 없으면 NULL). 최신 판정 = (created_at desc, id desc) 첫 행이라
 * human_labels_channel_latest_idx로 한 행만 읽는다
 */
function selectLatestLabelStatus(channelId: AnyColumn | SQL): SQL<HumanReviewStatus | null> {
  return sql<HumanReviewStatus | null>`(
    SELECT ${humanLabels.status} FROM ${humanLabels}
    WHERE ${humanLabels.channelId} = ${channelId}
    ORDER BY ${humanLabels.createdAt} DESC, ${humanLabels.id} DESC
    LIMIT 1
  )`
}

/** 상태 갱신 대상 실행 행이 없거나 이미 끝났음. SQLSTATE no_data_found(P0002)로 DbWriteError 코드에 실린다. */
function createRunNotStartedError(): Error {
  return Object.assign(new Error('started 상태의 실행 행이 없음'), { code: 'P0002' })
}

/** channel_id 문자열 오름차순 */
function compareChannelId(a: { channelId: string }, b: { channelId: string }): number {
  if (a.channelId === b.channelId) return 0
  return a.channelId < b.channelId ? -1 : 1
}
