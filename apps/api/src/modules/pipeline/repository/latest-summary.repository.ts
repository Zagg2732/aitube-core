// 영상별 대표 요약 조회(공개 카탈로그가 PipelineSummaryService로 읽는다). 대표 요약은 관리자 화면과 같은 대표 요약 잡
// (selectLatestJobPerVideo)의 최신 세대 요약 리비전이고, 요약 리비전이 없는 영상은 나오지 않는다. 리비전은 불변이라 잠그지 않는다.
// 호출자가 준 영상 조건(공개 피드의 현재 승인 채널)은 같은 SQL 안에서 정렬·LIMIT 전에 건다(쪽이 비거나 누락되지 않게).
import type { ClassificationCategory, NormalizedSummary } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { type AnyColumn, and, desc, eq, getTableName, type SQL, sql } from 'drizzle-orm'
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

/** 목록의 이어 읽기 위치: 이전 쪽 마지막 행의 정렬 키(리비전 저장 시각, videoId) */
export interface SummaryPosition {
  createdAt: Date | string
  videoId: string
}

/** 대표 요약의 한 줄 요약과 리비전 저장 시각 */
export interface LatestSummaryHeadlineRow {
  videoId: string
  oneLine: string
  createdAt: Date
  cursorTimestamp: string
  modelCategory: ClassificationCategory | null
}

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

  /** 대표 요약이 있고 videoCondition을 만족하는 영상을 (리비전 저장 시각, videoId) 내림차순으로 after 다음부터 limit건 준다 */
  async listLatestSummaryHeadlines(
    after: SummaryPosition | null,
    limit: number,
    videoCondition: VideoCondition,
  ): Promise<LatestSummaryHeadlineRow[]> {
    const latest = selectLatestSummaryPerVideo(this.#db)
    const batch = this.#db
      .select({
        videoId: latest.videoId,
        oneLine: sql<string>`${latest.summary}->>'oneLine'`.as('one_line'),
        createdAt: latest.createdAt,
      })
      .from(latest)
      .where(
        and(
          videoCondition(latest.videoId),
          after === null
            ? undefined
            : sql`(${latest.createdAt}, ${latest.videoId}) < (${this.#resolveCursorTimestamp(after)}, ${after.videoId})`,
        ),
      )
      .orderBy(desc(latest.createdAt), desc(latest.videoId))
      .limit(limit)
      .as('summary_batch')
    const classification = selectLatestVideoClassification(this.#db, batch.videoId)
    return dbWrite(getTableName(summaryRevisions), '대표 요약 목록 조회', () =>
      this.#db
        .select({
          videoId: batch.videoId,
          oneLine: batch.oneLine,
          createdAt: batch.createdAt,
          // 묶음 사이의 키셋에서 PostgreSQL 시각의 마이크로초를 유지한다.
          cursorTimestamp: sql<string>`${batch.createdAt}::text`,
          modelCategory: classification.category,
        })
        .from(batch)
        .leftJoinLateral(classification, sql`TRUE`)
        .orderBy(desc(batch.createdAt), desc(batch.videoId)),
    )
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

  #resolveCursorTimestamp({ createdAt, videoId }: SummaryPosition) {
    if (typeof createdAt === 'string') return sql`${createdAt}::timestamptz`

    // 외부 커서의 밀리초에서 대표 요약의 원래 키셋 시각을 복원한다.
    const timestamp = sql`${createdAt.toISOString()}::timestamptz`
    const latest = selectLatestSummaryPerVideo(this.#db, videoId)
    return sql`COALESCE((
      SELECT ${latest.createdAt}
      FROM ${latest}
      WHERE ${latest.createdAt} >= ${timestamp}
        AND ${latest.createdAt} < ${timestamp} + INTERVAL '1 millisecond'
    ), ${timestamp})`
  }
}

/** 영상마다 대표 요약 잡(관리자 화면과 같은 선택)의 최신 세대 요약 리비전 하나(videoId를 주면 그 영상만) */
function selectLatestSummaryPerVideo(db: SummaryReader, videoId?: string) {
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
    .as('latest_summary')
}
