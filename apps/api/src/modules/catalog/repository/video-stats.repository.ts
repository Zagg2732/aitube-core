import { Inject, Injectable } from '@nestjs/common'
import { and, getTableName, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import {
  type Database,
  type DatabaseTransaction,
  DB,
} from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import type { VideoStatsSource } from '../domain/public-video.js'
import {
  getVideoStatsDelayMs,
  VIDEO_STATS_INTERVAL_MS,
  type VideoStatsBatch,
} from '../domain/video-stats.js'
import { videoStats, videoStatsHistory, videoStatsSchedule } from '../schema/catalog.schema.js'

type RefreshStats = (transaction: DatabaseTransaction) => Promise<boolean>

const LOCK_RETRY_MS = 60_000
const publicStatsFields = {
  videoId: videoStats.videoId,
  // fetched_at 필터와 CHECK 제약이 조회수와 수집 시각을 함께 보장한다.
  viewCount: sql`${videoStats.viewCount}`.mapWith(videoStats.viewCount),
  likeCount: videoStats.likeCount,
  fetchedAt: sql`${videoStats.fetchedAt}`.mapWith(videoStats.fetchedAt),
}

@Injectable()
export class VideoStatsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findVideoStats(videoIds: readonly string[]): Promise<Map<string, VideoStatsSource>> {
    if (videoIds.length === 0) return new Map()
    const rows = await dbWrite(getTableName(videoStats), '공개 영상 통계 조회', () =>
      this.db
        .select(publicStatsFields)
        .from(videoStats)
        .where(and(inArray(videoStats.videoId, videoIds), isNotNull(videoStats.fetchedAt))),
    )
    return new Map(rows.map(({ videoId, ...stats }) => [videoId, stats]))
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
