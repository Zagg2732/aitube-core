// 일일 요약(ops)의 처리 집계: 구간 안 완료 수(종류별), 지금 대기·실행 중 수, 구간 안에 실패해 아직 FAILED인 수.
import { Inject, Injectable } from '@nestjs/common'
import { and, count, eq, getTableName, gte, lt, type SQL, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { completionReceipts, jobs } from '../schema/pipeline.schema.js'

/** 구간 [start, end)의 처리 집계. queued·running은 조회 시점 값이다 */
export interface ProcessingSummary {
  completed: { transcribe: number; summarize: number; classify: number }
  queued: number
  running: number
  failed: number
}

@Injectable()
export class DailyReportRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 완료는 completed_at이 구간 안인 완료 영수증을 채워진 리비전 열로 종류별로 센다(영수증은 리비전 하나만 갖는다).
   * 실패는 failed_at이 구간 안이고 지금도 FAILED인 잡만(재시도로 다시 대기하면 빠진다)
   */
  summarizeProcessing(start: Date, end: Date): Promise<ProcessingSummary> {
    return dbWrite(getTableName(jobs), '일일 요약 처리 집계', async () => {
      const [[completed], [current]] = await Promise.all([
        this.#db
          .select({
            transcribe: count(completionReceipts.revisionId),
            summarize: count(completionReceipts.summaryRevisionId),
            classify: count(completionReceipts.classificationRevisionId),
          })
          .from(completionReceipts)
          .where(
            and(
              gte(completionReceipts.completedAt, start),
              lt(completionReceipts.completedAt, end),
            ),
          ),
        this.#db
          .select({
            queued: countWhere(eq(jobs.state, 'QUEUED')),
            running: countWhere(eq(jobs.state, 'RUNNING')),
            failed: countWhere(
              and(eq(jobs.state, 'FAILED'), gte(jobs.failedAt, start), lt(jobs.failedAt, end)),
            ),
          })
          .from(jobs),
      ])
      return { completed, ...current }
    })
  }
}

/** 조건을 만족하는 행 수(집계 FILTER) */
function countWhere(condition: SQL | undefined) {
  return sql<number>`COUNT(*) FILTER (WHERE ${condition})`.mapWith(Number)
}
