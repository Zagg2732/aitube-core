// Postgres `ops` 스키마 테이블 정의(Drizzle). 마이그레이션 SQL은 drizzle-kit generate로 apps/api/drizzle/에 만든다.
import { sql } from 'drizzle-orm'
import { bigint, check, integer, jsonb, pgSchema, text, timestamp } from 'drizzle-orm/pg-core'
import { DAILY_SUMMARY_READY_KIND } from '../domain/daily-summary.js'

/** 운영 이벤트 종류 */
export type OpsEventKind = typeof DAILY_SUMMARY_READY_KIND

/** 이벤트 payload: 식별자·구간만(요약 숫자는 싣지 않는다: 읽는 쪽이 조회 때 계산한다) */
export interface OpsEventPayload {
  reportId: string
  periodStart: string
  periodEnd: string
}

export const opsSchema = pgSchema('ops')

/**
 * 운영 이벤트 원장. ROLE=jobs 실행기가 일일 요약 경계(Asia/Seoul 09·21시)마다 직전 12시간 구간의 daily_summary.ready를
 * 한 행 넣는다(report_id UNIQUE라 같은 구간은 한 번). 소비자 claim·ack는 아직 없다(RPT-2).
 */
export const opsEvents = opsSchema.table(
  'events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kind: text('kind').$type<OpsEventKind>().notNull(),
    schemaVersion: integer('schema_version').notNull(),
    /** 구간에서 정해지는 안정 보고 ID(domain toDailySummaryReportId) */
    reportId: text('report_id').notNull().unique('events_report_id_unique'),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    payload: jsonb('payload').$type<OpsEventPayload>().notNull(),
  },
  (table) => [
    check('events_kind_check', sql`${table.kind} IN ('${sql.raw(DAILY_SUMMARY_READY_KIND)}')`),
    check('events_schema_version_check', sql`${table.schemaVersion} >= 1`),
    check('events_period_check', sql`${table.periodEnd} > ${table.periodStart}`),
  ],
)
