// 영상별 대표 요약 조회(공개 카탈로그가 PipelineSummaryService로 읽는다). 대표 요약은 관리자 화면과 같은 대표 요약 잡
// (selectLatestJobPerVideo)의 최신 세대 요약 리비전이고, 요약 리비전이 없는 영상은 나오지 않는다. 리비전은 불변이라 잠그지 않는다.
// 공개 피드 후보에는 현재 승인 채널 조건을 넣어 catalog의 정렬·LIMIT 전에 적용한다.
import type { ClassificationCategory, NormalizedSummary } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { type AnyColumn, desc, eq, getTableName, type SQL, sql } from 'drizzle-orm'
import {
  type Database,
  type DatabaseTransaction,
  DB,
} from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { summaryRevisions } from '../schema/pipeline.schema.js'
import { selectLatestJobPerVideo } from './pipeline.repository.js'
import { selectLatestVideoClassification } from './summarized-video-classification.repository.js'

type SummaryReader = Database | DatabaseTransaction

/** 영상 ID 열을 받아 그 영상을 남길 조건을 만든다 */
export type VideoCondition = (videoId: AnyColumn) => SQL

export type VideoPublishedAtExpression = (videoId: AnyColumn) => SQL<Date | null>

/** 대표 요약 리비전 본문(정규화한 요약 전체)과 저장 시각 */
export interface LatestSummaryRow {
  videoId: string
  createdAt: Date
  summary: NormalizedSummary
  modelCategory: ClassificationCategory | null
}

@Injectable()
export class LatestSummaryRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  buildPublicFeedCandidates(
    videoCondition: VideoCondition,
    videoPublishedAt: VideoPublishedAtExpression,
  ) {
    const latest = selectLatestSummaryPerVideo(this.#db)
    const classification = selectLatestVideoClassification(this.#db, latest.videoId)
    return this.#db
      .select({
        videoId: latest.videoId,
        oneLine: sql<string>`${latest.summary}->>'oneLine'`.as('one_line'),
        createdAt: latest.createdAt,
        modelCategory: classification.category,
        publishedAt: videoPublishedAt(latest.videoId).as('published_at'),
      })
      .from(latest)
      .leftJoinLateral(classification, sql`TRUE`)
      .where(videoCondition(latest.videoId))
      .as('public_feed_candidate')
  }

  async listLatestSummaryVideoIds(
    reader: SummaryReader,
    videoCondition: VideoCondition,
  ): Promise<string[]> {
    const latest = selectLatestSummaryPerVideo(reader)
    const rows = await dbWrite(getTableName(summaryRevisions), '대표 요약 영상 ID 조회', () =>
      reader
        .select({ videoId: latest.videoId })
        .from(latest)
        .where(videoCondition(latest.videoId))
        .orderBy(latest.videoId),
    )
    return rows.map(({ videoId }) => videoId)
  }

  /** 영상의 대표 요약. 요약 잡이나 요약 리비전이 없거나 videoCondition을 만족하지 않으면 null */
  async findLatestSummary(
    videoId: string,
    videoCondition: VideoCondition,
  ): Promise<LatestSummaryRow | null> {
    const latest = selectLatestSummaryPerVideo(this.#db, videoId)
    const classification = selectLatestVideoClassification(this.#db, latest.videoId)
    const [row] = await dbWrite(getTableName(summaryRevisions), '대표 요약 조회', () =>
      this.#db
        .select({
          videoId: latest.videoId,
          createdAt: latest.createdAt,
          summary: latest.summary,
          modelCategory: classification.category,
        })
        .from(latest)
        .leftJoinLateral(classification, sql`TRUE`)
        .where(videoCondition(latest.videoId)),
    )
    return row ?? null
  }
}

/** 영상마다 대표 요약 잡(관리자 화면과 같은 선택)의 최신 세대 요약 리비전 하나(videoId를 주면 그 영상만) */
export function selectLatestSummaryPerVideo(db: SummaryReader, videoId?: string) {
  const summarize = selectLatestJobPerVideo(db, 'summarize', videoId)
  return db
    .selectDistinctOn([summaryRevisions.videoId], {
      videoId: summaryRevisions.videoId,
      // 다른 리비전 서브쿼리(전사)와 한 SELECT에 놓일 때 열 이름이 겹치지 않게 별칭을 준다
      revisionId: sql<number>`${summaryRevisions.id}`.as('summary_revision_id'),
      summary: summaryRevisions.summary,
      createdAt: summaryRevisions.createdAt,
    })
    .from(summaryRevisions)
    .innerJoin(summarize, eq(summarize.jobKey, summaryRevisions.jobKey))
    .orderBy(summaryRevisions.videoId, desc(summaryRevisions.generation))
    .as('latest_summary')
}
