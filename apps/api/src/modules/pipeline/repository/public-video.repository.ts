// 공개(무인증) 영상 피드·상세 조회. 영상의 대표 요약은 관리자 화면과 같은 대표 요약 잡(selectLatestJobPerVideo)의
// 최신 세대 요약 리비전이고, 요약 리비전이 없는 영상은 나오지 않는다. 리비전은 불변이라 잠그지 않는다.
import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, getTableName, lt, or, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import type { PublicFeedCursor, PublicSummary, PublicSummaryRow } from '../domain/public-video.js'
import { summaryRevisions } from '../schema/pipeline.schema.js'
import { selectLatestJobPerVideo } from './pipeline.repository.js'
import { toPublicSummaryBody } from './public-video.mapper.js'

@Injectable()
export class PublicVideoRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /** 대표 요약이 있는 영상을 (리비전 저장 시각, videoId) 내림차순으로 after 다음부터 limit건 준다 */
  async listPublicSummaries(
    after: PublicFeedCursor | null,
    limit: number,
  ): Promise<PublicSummaryRow[]> {
    const latest = selectLatestSummaryPerVideo(this.#db)
    return dbWrite(getTableName(summaryRevisions), '공개 목록 조회', () =>
      this.#db
        .select({
          videoId: latest.videoId,
          oneLine: sql<string>`${latest.summary}->>'oneLine'`,
          summarizedAt: latest.createdAt,
        })
        .from(latest)
        .where(
          after === null
            ? undefined
            : or(
                lt(latest.createdAt, after.summarizedAt),
                and(eq(latest.createdAt, after.summarizedAt), lt(latest.videoId, after.videoId)),
              ),
        )
        .orderBy(desc(latest.createdAt), desc(latest.videoId))
        .limit(limit),
    )
  }

  /** 영상의 대표 요약. 요약 잡이나 요약 리비전이 없으면 null */
  async findPublicSummary(videoId: string): Promise<PublicSummary | null> {
    const latest = selectLatestSummaryPerVideo(this.#db, videoId)
    const [row] = await dbWrite(getTableName(summaryRevisions), '공개 상세 조회', () =>
      this.#db
        .select({ videoId: latest.videoId, summary: latest.summary, createdAt: latest.createdAt })
        .from(latest),
    )
    if (row === undefined) return null
    return {
      videoId: row.videoId,
      summarizedAt: row.createdAt,
      body: toPublicSummaryBody(row.summary),
    }
  }
}

/** 영상마다 대표 요약 잡(관리자 화면과 같은 선택)의 최신 세대 요약 리비전 하나(videoId를 주면 그 영상만) */
function selectLatestSummaryPerVideo(db: Database, videoId?: string) {
  const summarize = selectLatestJobPerVideo(db, 'summarize', videoId)
  return db
    .selectDistinctOn([summaryRevisions.videoId], {
      videoId: summaryRevisions.videoId,
      summary: summaryRevisions.summary,
      createdAt: summaryRevisions.createdAt,
    })
    .from(summaryRevisions)
    .innerJoin(summarize, eq(summarize.jobKey, summaryRevisions.jobKey))
    .orderBy(summaryRevisions.videoId, desc(summaryRevisions.generation))
    .as('public_summary')
}
