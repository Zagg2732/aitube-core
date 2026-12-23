import { Inject, Injectable } from '@nestjs/common'
import { and, eq, getTableName, inArray, isNull, or, sql } from 'drizzle-orm'
import {
  type Database,
  type DatabaseTransaction,
  DB,
} from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { PipelineSummaryService } from '../../pipeline/pipeline.service.js'
import type { VideoStatsSource } from '../domain/public-video.js'
import {
  getVideoStatsDelayMs,
  VIDEO_STATS_INTERVAL_MS,
  type VideoStatsBatch,
} from '../domain/video-stats.js'
import { videoStats, videoStatsHistory, videoStatsSchedule } from '../schema/catalog.schema.js'

type RefreshStats = (transaction: DatabaseTransaction) => Promise<boolean>

/** 승인 채널 수집 시점 통계 서브쿼리(discovery가 pipeline을 거쳐 준다) */
export type CollectedVideoStats = ReturnType<PipelineSummaryService['buildCollectedVideoStats']>

const LOCK_RETRY_MS = 60_000

/**
 * 공개 통계 열(목록·상세·조회수 정렬·커서가 같이 쓴다): 정기 갱신 값(video_stats에 표본이 있음)이 있으면 그것,
 * 없으면 수집 시점 값. 두 쪽 모두 행이 없으면 조회수·수집 시각이 NULL이다.
 * video_stats는 CHECK 제약으로 조회수와 수집 시각이 함께 있고, 수집 시점 서브쿼리는 조회수가 있는 행만 담는다
 */
export function buildPublicStatsFields(collected: CollectedVideoStats) {
  const hasPeriodic = sql`${videoStats.fetchedAt} IS NOT NULL`
  return {
    viewCount: sql<
      bigint | null
    >`COALESCE(${videoStats.viewCount}, ${collected.viewCount})`.mapWith(videoStats.viewCount),
    likeCount: sql<bigint | null>`CASE WHEN ${hasPeriodic} THEN ${videoStats.likeCount}
      ELSE ${collected.likeCount} END`.mapWith(videoStats.likeCount),
    fetchedAt: sql<Date | null>`CASE WHEN ${hasPeriodic} THEN ${videoStats.fetchedAt}
      ELSE ${collected.fetchedAt} END`.mapWith(videoStats.fetchedAt),
  }
}

@Injectable()
export class VideoStatsRepository {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly summaries: PipelineSummaryService,
  ) {}

  /** 영상별 공개 통계(정기 갱신 값 우선, 없으면 수집 시점 값). 둘 다 없는 영상은 빠진다 */
  async findVideoStats(videoIds: readonly string[]): Promise<Map<string, VideoStatsSource>> {
    if (videoIds.length === 0) return new Map()
    const collected = this.summaries.buildCollectedVideoStats()
    const { viewCount, likeCount, fetchedAt } = buildPublicStatsFields(collected)
    const rows = await dbWrite(getTableName(videoStats), '공개 영상 통계 조회', () =>
      this.db
        .select({
          videoId: sql<string>`COALESCE(${videoStats.videoId}, ${collected.videoId})`,
          viewCount,
          likeCount,
          fetchedAt,
        })
        .from(videoStats)
        .fullJoin(collected, eq(collected.videoId, videoStats.videoId))
        .where(
          and(
            or(inArray(videoStats.videoId, videoIds), inArray(collected.videoId, videoIds)),
            sql`${viewCount} IS NOT NULL`,
          ),
        ),
    )
    // 조회수가 있으면 수집 시각도 있다(위 열 정의)
    return new Map(
      rows.map(({ videoId, viewCount, likeCount, fetchedAt }) => [
        videoId,
        { viewCount: viewCount as bigint, likeCount, fetchedAt: fetchedAt as Date },
      ]),
    )
  }

  async runDueVideoStatsRefresh(refresh: RefreshStats): Promise<number> {
    return dbWrite(getTableName(videoStatsSchedule), '통계 수집 일정 갱신', () =>
      this.db.transaction(async (transaction) => {
        const [schedule] = await transaction
          .select()
          .from(videoStatsSchedule)
          .for('update', { skipLocked: true })
        if (schedule === undefined) return LOCK_RETRY_MS

        const delay = getVideoStatsDelayMs(schedule, new Date())
        if (delay > 0) return delay

        const hasSucceeded = await refresh(transaction)
        const completedAt = new Date()
        await transaction.update(videoStatsSchedule).set({
          lastFailedAt: hasSucceeded ? null : completedAt,
          lastSucceededAt: hasSucceeded ? completedAt : schedule.lastSucceededAt,
        })
        return VIDEO_STATS_INTERVAL_MS
      }),
    )
  }

  async saveVideoStatsBatch(
    transaction: DatabaseTransaction,
    batch: VideoStatsBatch,
  ): Promise<void> {
    const { samples, missingIds, fetchedAt } = batch
    const rows = samples.map((sample) => ({ ...sample, fetchedAt }))
    const missing = missingIds.map((videoId) => ({
      videoId,
      missingSince: fetchedAt,
    }))
    // 이력 또는 누락 기록에 실패해도 해당 묶음만 되돌리고 다음 묶음은 같은 일정 잠금 아래서 처리한다.
    await dbWrite(getTableName(videoStats), '영상 통계 묶음 저장', () =>
      transaction.transaction(async (batchTransaction) => {
        if (rows.length > 0) {
          await batchTransaction
            .insert(videoStats)
            .values(rows)
            .onConflictDoUpdate({
              target: videoStats.videoId,
              set: {
                viewCount: sql`EXCLUDED.${sql.identifier(videoStats.viewCount.name)}`,
                likeCount: sql`EXCLUDED.${sql.identifier(videoStats.likeCount.name)}`,
                commentCount: sql`EXCLUDED.${sql.identifier(videoStats.commentCount.name)}`,
                fetchedAt,
                missingSince: null,
              },
            })
          await batchTransaction.insert(videoStatsHistory).values(rows)
        }
        if (missing.length > 0) {
          await batchTransaction
            .insert(videoStats)
            .values(missing)
            .onConflictDoUpdate({
              target: videoStats.videoId,
              set: { missingSince: fetchedAt },
              setWhere: isNull(videoStats.missingSince),
            })
        }
      }),
    )
  }
}
