// 관리자 잡 목록의 정렬·쪽 나누기·개수(GET /admin/pipeline/jobs). pipeline이 준 후보 서브쿼리(필터 적용)에 공개 통계(정기 갱신 우선,
// 없으면 수집 시점 값 — 공개 피드와 같은 buildPublicStatsFields)를 붙여 DB에서 정렬한다. 현 규모(수천 편)라 OFFSET을 쓴다.
import type { AdminJobFilter, AdminJobSort } from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import { asc, eq, getTableName, type SQL, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { PipelineJobListService, PipelineSummaryService } from '../../pipeline/pipeline.service.js'
import type { AdminJobListEntry } from '../domain/admin-job-list.js'
import { videoStats } from '../schema/catalog.schema.js'
import { buildPublicStatsFields } from './video-stats.repository.js'

/** 정렬된 한 쪽과 필터에 맞는 전체 영상 수 */
export interface AdminJobListPage {
  entries: AdminJobListEntry[]
  total: number
}

@Injectable()
export class AdminJobListRepository {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly jobs: PipelineJobListService,
    private readonly summaries: PipelineSummaryService,
  ) {}

  /** 모두 내림차순·값 없음은 맨 뒤·동점은 videoId 오름차순. offset이 끝을 넘으면 빈 쪽과 total */
  async listJobListPage(
    filter: AdminJobFilter,
    sort: AdminJobSort,
    offset: number,
    limit: number,
  ): Promise<AdminJobListPage> {
    const candidates = this.jobs.buildJobListCandidates(filter)
    const collected = this.summaries.buildCollectedVideoStats()
    const stats = buildPublicStatsFields(collected)
    const sortKeys: Record<AdminJobSort, SQL> = {
      processed: sql`${candidates.processedAt}`,
      uploaded: sql`${candidates.publishedAt}`,
      views: stats.viewCount,
      likes: stats.likeCount,
    }
    const counted = this.jobs.buildJobListCandidates(filter)
    const [entries, [{ total }]] = await Promise.all([
      dbWrite(getTableName(videoStats), '관리자 잡 목록 조회', () =>
        this.db
          .select({
            videoId: candidates.videoId,
            publishedAt: candidates.publishedAt,
            viewCount: stats.viewCount,
            likeCount: stats.likeCount,
          })
          .from(candidates)
          .leftJoin(videoStats, eq(videoStats.videoId, candidates.videoId))
          .leftJoin(collected, eq(collected.videoId, candidates.videoId))
          .orderBy(sql`${sortKeys[sort]} DESC NULLS LAST`, asc(candidates.videoId))
          .offset(offset)
          .limit(limit),
      ),
      dbWrite(getTableName(videoStats), '관리자 잡 목록 개수', () =>
        this.db.select({ total: sql<number>`COUNT(*)::int` }).from(counted),
      ),
    ])
    // 후보의 videoId는 전사 잡의 NOT NULL 열이다(drizzle은 서브쿼리 from의 열을 nullable로 추론한다)
    return { entries: entries as AdminJobListEntry[], total }
  }
}
