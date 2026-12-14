// 영상별 대표 요약 조회(공개 카탈로그가 PipelineSummaryService로 읽는다). 대표 요약은 관리자 화면과 같은 대표 요약 잡
// (selectLatestJobPerVideo)의 최신 세대 요약 리비전이고, 요약 리비전이 없는 영상은 나오지 않는다. 리비전은 불변이라 잠그지 않는다.
import type { NormalizedSummary } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, getTableName, lt, or, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { summaryRevisions } from '../schema/pipeline.schema.js'
import { selectLatestJobPerVideo } from './pipeline.repository.js'

/** 목록의 이어 읽기 위치: 이전 쪽 마지막 행의 정렬 키(리비전 저장 시각, videoId) */
export interface SummaryPosition {
  createdAt: Date
  videoId: string
}

/** 대표 요약의 한 줄 요약과 리비전 저장 시각 */
export interface LatestSummaryHeadlineRow {
  videoId: string
  oneLine: string
  createdAt: Date
}

/** 대표 요약 리비전 본문(정규화한 요약 전체)과 저장 시각 */
export interface LatestSummaryRow {
  videoId: string
  createdAt: Date
  summary: NormalizedSummary
}

@Injectable()
export class LatestSummaryRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /** 대표 요약이 있는 영상을 (리비전 저장 시각, videoId) 내림차순으로 after 다음부터 limit건 준다 */
  async listLatestSummaryHeadlines(
    after: SummaryPosition | null,
    limit: number,
  ): Promise<LatestSummaryHeadlineRow[]> {
    const latest = selectLatestSummaryPerVideo(this.#db)
    return dbWrite(getTableName(summaryRevisions), '대표 요약 목록 조회', () =>
      this.#db
        .select({
          videoId: latest.videoId,
          oneLine: sql<string>`${latest.summary}->>'oneLine'`,
          createdAt: latest.createdAt,
        })
        .from(latest)
        .where(
          after === null
            ? undefined
            : or(
                lt(latest.createdAt, after.createdAt),
                and(eq(latest.createdAt, after.createdAt), lt(latest.videoId, after.videoId)),
              ),
        )
        .orderBy(desc(latest.createdAt), desc(latest.videoId))
        .limit(limit),
    )
  }

  /** 영상의 대표 요약. 요약 잡이나 요약 리비전이 없으면 null */
  async findLatestSummary(videoId: string): Promise<LatestSummaryRow | null> {
    const latest = selectLatestSummaryPerVideo(this.#db, videoId)
    const [row] = await dbWrite(getTableName(summaryRevisions), '대표 요약 조회', () =>
      this.#db
        .select({ videoId: latest.videoId, createdAt: latest.createdAt, summary: latest.summary })
        .from(latest),
    )
    return row ?? null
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
    .as('latest_summary')
}
