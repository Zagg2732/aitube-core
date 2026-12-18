import type { PublicVideoCategory } from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, getTableName, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { PipelineSummaryService } from '../../pipeline/pipeline.service.js'
import { PUBLIC_VIDEO_PAGE_SIZE, type PublicFeedRow } from '../domain/public-video.js'
import type { PublicFeedCursor } from '../domain/video-cursor.js'
import { categoryDecisions, videoStats } from '../schema/catalog.schema.js'
import { latestCategoryDecisionOrder } from './category-decision.repository.js'

type PublicFeedRecord = Omit<PublicFeedRow, 'video'> & { publishedAt: Date | null }

const UPLOAD_TIME_ZONE = 'Asia/Seoul'

@Injectable()
export class PublicFeedRepository {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly summaries: PipelineSummaryService,
  ) {}

  async listPublicFeed(
    category: PublicVideoCategory,
    after: PublicFeedCursor | null,
  ): Promise<PublicFeedRecord[]> {
    const candidates = this.summaries.buildPublicFeedCandidates()
    const decision = this.db
      .select({ category: categoryDecisions.category })
      .from(categoryDecisions)
      .where(eq(categoryDecisions.videoId, candidates.videoId))
      .orderBy(...latestCategoryDecisionOrder)
      .limit(1)
      .as('latest_category_decision')

    const uploadDate = sql`CAST(${candidates.publishedAt} AT TIME ZONE ${UPLOAD_TIME_ZONE} AS date)`
    // NULL을 최솟값으로 바꿔 정렬과 커서의 튜플 비교에 같은 키를 쓴다. 수집한 조회수는 음수가 아니다.
    const uploadKey = sql`COALESCE(${uploadDate}, '-infinity'::date)`
    const viewsKey = sql`COALESCE(${videoStats.viewCount}, -1)`
    const rows = await dbWrite(getTableName(videoStats), '공개 영상 목록 조회', () =>
      this.db
        .select({
          videoId: candidates.videoId,
          oneLine: candidates.oneLine,
          createdAt: candidates.createdAt,
          publishedAt: candidates.publishedAt,
          uploadDate: sql<string | null>`TO_CHAR(${uploadDate}, 'YYYY-MM-DD')`,
          viewCount: videoStats.viewCount,
          likeCount: videoStats.likeCount,
          fetchedAt: videoStats.fetchedAt,
        })
        .from(candidates)
        .leftJoinLateral(decision, sql`TRUE`)
        .leftJoin(videoStats, eq(videoStats.videoId, candidates.videoId))
        .where(
          and(
            sql`COALESCE(${decision.category}, ${candidates.modelCategory}) = ${category}`,
            after === null
              ? undefined
              : sql`(${uploadKey}, ${viewsKey}, ${candidates.videoId}) <
                  (COALESCE(${after.uploadDate}::date, '-infinity'::date),
                   COALESCE(${after.viewCount?.toString() ?? null}::bigint, -1), ${after.videoId})`,
          ),
        )
        .orderBy(desc(uploadKey), desc(viewsKey), desc(candidates.videoId))
        .limit(PUBLIC_VIDEO_PAGE_SIZE + 1),
    )
    return rows.map(({ viewCount, likeCount, fetchedAt, ...row }) => ({
      ...row,
      category,
      // 통계 CHECK 제약이 조회수와 수집 시각의 존재 여부를 함께 보장한다.
      stats:
        viewCount === null ? undefined : { viewCount, likeCount, fetchedAt: fetchedAt as Date },
    }))
  }
}
