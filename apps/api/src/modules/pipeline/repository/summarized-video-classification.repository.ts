import { Inject, Injectable } from '@nestjs/common'
import { type AnyColumn, desc, eq, getTableName, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { classificationRevisions, summaryRevisions } from '../schema/pipeline.schema.js'

export type ModelClassification = Pick<
  typeof classificationRevisions.$inferSelect,
  'id' | 'category' | 'runnerUp' | 'reason' | 'model' | 'promptVersion' | 'createdAt'
>

export interface SummarizedVideoPosition {
  videoId: string
  summarizedAt: Date | string
}

export interface SummarizedVideoClassificationRow extends SummarizedVideoPosition {
  summarizedAt: string
  classification: ModelClassification | null
}

@Injectable()
export class SummarizedVideoClassificationRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  listSummarizedVideoClassifications(
    after: SummarizedVideoPosition | null,
    limit: number,
  ): Promise<SummarizedVideoClassificationRow[]> {
    return this.#readClassifications(after, limit)
  }

  async findSummarizedVideoClassification(
    videoId: string,
  ): Promise<SummarizedVideoClassificationRow | null> {
    const [row] = await this.#readClassifications(null, 1, videoId)
    return row ?? null
  }

  #readClassifications(after: SummarizedVideoPosition | null, limit: number, videoId?: string) {
    const summarized = this.db
      .selectDistinctOn([summaryRevisions.videoId], {
        videoId: summaryRevisions.videoId,
        createdAt: summaryRevisions.createdAt,
      })
      .from(summaryRevisions)
      .where(videoId === undefined ? undefined : eq(summaryRevisions.videoId, videoId))
      .orderBy(summaryRevisions.videoId, desc(summaryRevisions.createdAt))
      .as('summarized_video')

    const classification = selectLatestVideoClassification(this.db, summarized.videoId)

    return dbWrite(getTableName(summaryRevisions), '요약된 영상 분류 조회', () =>
      this.db
        .select({
          videoId: summarized.videoId,
          // 페이지 경계는 PostgreSQL 시각의 마이크로초까지 유지한다.
          summarizedAt: sql<string>`${summarized.createdAt}::text`,
          classification: {
            id: classification.id,
            category: classification.category,
            runnerUp: classification.runnerUp,
            reason: classification.reason,
            model: classification.model,
            promptVersion: classification.promptVersion,
            createdAt: classification.createdAt,
          },
        })
        .from(summarized)
        .leftJoinLateral(classification, sql`TRUE`)
        .where(
          after === null
            ? undefined
            : sql`(${summarized.createdAt}, ${summarized.videoId}) < (${this.#resolveCursorTimestamp(after)}, ${after.videoId})`,
        )
        .orderBy(desc(summarized.createdAt), desc(summarized.videoId))
        .limit(limit),
    )
  }

  #resolveCursorTimestamp({ summarizedAt, videoId }: SummarizedVideoPosition) {
    if (typeof summarizedAt === 'string') return sql`${summarizedAt}::timestamptz`

    // 외부 커서의 밀리초에 해당하는 기존 요약에서 원래 키셋 시각을 복원한다.
    const timestamp = sql`${summarizedAt.toISOString()}::timestamptz`
    return sql`COALESCE((
      SELECT MAX(${summaryRevisions.createdAt})
      FROM ${summaryRevisions}
      WHERE ${summaryRevisions.videoId} = ${videoId}
        AND ${summaryRevisions.createdAt} >= ${timestamp}
        AND ${summaryRevisions.createdAt} < ${timestamp} + INTERVAL '1 millisecond'
    ), ${timestamp})`
  }
}

export function selectLatestVideoClassification(db: Database, videoId: AnyColumn) {
  return db
    .select({
      id: classificationRevisions.id,
      category: classificationRevisions.category,
      runnerUp: classificationRevisions.runnerUp,
      reason: classificationRevisions.reason,
      model: classificationRevisions.model,
      promptVersion: classificationRevisions.promptVersion,
      createdAt: classificationRevisions.createdAt,
    })
    .from(classificationRevisions)
    .where(eq(classificationRevisions.videoId, videoId))
    .orderBy(desc(classificationRevisions.createdAt), desc(classificationRevisions.id))
    .limit(1)
    .as('latest_classification')
}
