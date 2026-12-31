// 운영 이벤트 원장(ops.events) Postgres 리포지토리.
import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, getTableName } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import {
  DAILY_SUMMARY_READY_KIND,
  DAILY_SUMMARY_SCHEMA_VERSION,
  type SummaryPeriod,
  toDailySummaryReportId,
} from '../domain/daily-summary.js'
import { opsEvents } from '../schema/ops.schema.js'

/** 원장의 일일 요약 이벤트 하나(요약 조회가 구간을 읽는다) */
export interface DailySummaryEvent {
  reportId: string
  schemaVersion: number
  periodStart: Date
  periodEnd: Date
}

@Injectable()
export class OpsEventRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** report_id의 일일 요약 이벤트. 원장에 없으면 null */
  findDailySummaryEvent(reportId: string): Promise<DailySummaryEvent | null> {
    return dbWrite(getTableName(opsEvents), '일일 요약 이벤트 조회', async () => {
      const [event] = await this.db
        .select({
          reportId: opsEvents.reportId,
          schemaVersion: opsEvents.schemaVersion,
          periodStart: opsEvents.periodStart,
          periodEnd: opsEvents.periodEnd,
        })
        .from(opsEvents)
        .where(and(eq(opsEvents.kind, DAILY_SUMMARY_READY_KIND), eq(opsEvents.reportId, reportId)))
      return event ?? null
    })
  }

  /** 가장 늦은 일일 요약 이벤트의 구간 끝. 원장이 비어 있으면 null */
  findLatestDailySummaryPeriodEnd(): Promise<Date | null> {
    return dbWrite(getTableName(opsEvents), '마지막 일일 요약 조회', async () => {
      const [latest] = await this.db
        .select({ periodEnd: opsEvents.periodEnd })
        .from(opsEvents)
        .where(eq(opsEvents.kind, DAILY_SUMMARY_READY_KIND))
        .orderBy(desc(opsEvents.periodEnd))
        .limit(1)
      return latest?.periodEnd ?? null
    })
  }

  /** 구간마다 daily_summary.ready를 넣는다. 이미 있는 report_id는 건너뛴다. 새로 넣은 수 */
  insertDailySummaryEvents(periods: readonly SummaryPeriod[], createdAt: Date): Promise<number> {
    const rows = periods.map((period): typeof opsEvents.$inferInsert => {
      const reportId = toDailySummaryReportId(period)
      return {
        kind: DAILY_SUMMARY_READY_KIND,
        schemaVersion: DAILY_SUMMARY_SCHEMA_VERSION,
        reportId,
        periodStart: period.start,
        periodEnd: period.end,
        createdAt,
        payload: {
          reportId,
          periodStart: period.start.toISOString(),
          periodEnd: period.end.toISOString(),
        },
      }
    })
    return dbWrite(getTableName(opsEvents), '일일 요약 이벤트 기록', async () => {
      const inserted = await this.db
        .insert(opsEvents)
        .values(rows)
        .onConflictDoNothing({ target: opsEvents.reportId })
        .returning({ id: opsEvents.id })
      return inserted.length
    })
  }
}
