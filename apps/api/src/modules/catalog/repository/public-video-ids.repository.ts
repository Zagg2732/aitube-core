// 공개 영상 ID 목록(검색 결과 노출 조건). 공개 피드와 같은 조각(pipeline 공개 피드 후보, 최신 관리자 분류 결정)으로 만든다.
import { PUBLIC_VIDEO_CATEGORIES } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { count, getTableName, inArray, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { PipelineSummaryService } from '../../pipeline/pipeline.service.js'
import { categoryDecisions } from '../schema/catalog.schema.js'
import { selectLatestCategoryDecision } from './category-decision.repository.js'

/**
 * 공개 영상 ID 목록(검색이 결과를 거른다). 공개 피드와 같은 조각이다: 현재 승인 채널의 대표 요약 후보 + 최종 분류(관리자 결정 우선,
 * 없으면 모델)가 공개 분류. 서브쿼리로 넘기지 않고 실행해 값으로 돌려준다: 검색 SQL에 서브쿼리로 넣으면 플래너가 1행으로 추정해
 * 글자 후보는 chunk_terms 순차 스캔, 벡터 후보는 영상마다 인덱스 스캔을 고른다(LOAD-2 진단)
 */
@Injectable()
export class PublicVideoIdsRepository {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly summaries: PipelineSummaryService,
  ) {}

  async findPublicVideoIds(): Promise<string[]> {
    const rows = await dbWrite(getTableName(categoryDecisions), '공개 영상 ID 조회', () =>
      this.#selectPublicVideoIds(),
    )
    return rows.map(({ videoId }) => videoId)
  }

  /** 지금 공개된 영상 수(ID 목록과 같은 조건) */
  async countPublicVideos(): Promise<number> {
    const publicVideos = this.#selectPublicVideoIds().as('public_videos')
    const [row] = await dbWrite(getTableName(categoryDecisions), '공개 영상 수 조회', () =>
      this.db.select({ total: count() }).from(publicVideos),
    )
    return row.total
  }

  #selectPublicVideoIds() {
    const candidates = this.summaries.buildPublicFeedCandidates()
    const decision = selectLatestCategoryDecision(this.db, candidates.videoId)
    return this.db
      .select({ videoId: candidates.videoId })
      .from(candidates)
      .leftJoinLateral(decision, sql`TRUE`)
      .where(
        inArray(
          sql`COALESCE(${decision.category}, ${candidates.modelCategory})`,
          PUBLIC_VIDEO_CATEGORIES,
        ),
      )
  }
}
