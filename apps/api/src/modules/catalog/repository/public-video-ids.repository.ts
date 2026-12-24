// 공개 영상 ID 서브쿼리(검색 결과 노출 조건). 공개 피드와 같은 조각(pipeline 공개 피드 후보, 최신 관리자 분류 결정)으로 만든다.
import { PUBLIC_VIDEO_CATEGORIES } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { inArray, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { PipelineSummaryService } from '../../pipeline/pipeline.service.js'
import { selectLatestCategoryDecision } from './category-decision.repository.js'

/**
 * 공개 영상 ID 서브쿼리(검색이 결과를 거른다). 공개 피드와 같은 조각이다: 현재 승인 채널의 대표 요약 후보 + 최종 분류(관리자 결정 우선,
 * 없으면 모델)가 공개 분류. 쿼리를 만들기만 하고 실행하지 않는다
 */
@Injectable()
export class PublicVideoIdsRepository {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly summaries: PipelineSummaryService,
  ) {}

  buildPublicVideoIds() {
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
