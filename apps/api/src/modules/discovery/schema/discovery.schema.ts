// Postgres `discovery` 스키마 테이블 정의(Drizzle). 마이그레이션 SQL은 drizzle-kit generate로 apps/api/drizzle/에 만든다.
import type {
  ChannelProfile,
  ChannelSignals,
  Decision,
  HumanReviewReason,
  HumanReviewStatus,
  Reason,
} from '@aitube/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  HUMAN_REVIEW_REASON_CODES,
  HUMAN_REVIEW_REASONS,
  HUMAN_REVIEW_STATUSES,
} from '../domain/human-review.js'

export type RunStatus = (typeof RUN_STATUSES)[number]
export type RunFailureStage = (typeof RUN_FAILURE_STAGES)[number]
export type RunFailureCode = (typeof RUN_FAILURE_CODES)[number]

export const discoverySchema = pgSchema('discovery')

/** 1차 필터 대상 채널: 채널 입력값 + 판정 결과(ChannelEvaluation 기준) */
export const channelCandidates = discoverySchema.table(
  'channel_candidates',
  {
    channelId: text('channel_id').primaryKey(),
    title: text('title').notNull(),
    customUrl: text('custom_url'),
    thumbnailUrl: text('thumbnail_url'),
    description: text('description').notNull(),
    publishedAt: timestamptz('published_at'),
    country: text('country'),
    defaultLanguage: text('default_language'),
    // mode 'number': 계약(number)과 같고, 실제 값은 Number.MAX_SAFE_INTEGER(약 9e15)보다 훨씬 작다
    subscriberCount: bigint('subscriber_count', { mode: 'number' }),
    hiddenSubscriberCount: boolean('hidden_subscriber_count').notNull(),
    videoCount: integer('video_count'),
    viewCount: bigint('view_count', { mode: 'number' }),
    uploadsPlaylistId: text('uploads_playlist_id'),
    decision: text('decision').$type<Decision>().notNull(),
    reasons: jsonb('reasons').$type<Reason[]>().notNull(),
    signals: jsonb('signals').$type<ChannelSignals>().notNull(),
    ruleVersion: text('rule_version').notNull(),
    evaluatedAt: timestamptz('evaluated_at').notNull(),
    firstSeenAt: timestamptz('first_seen_at').notNull().defaultNow(),
    lastFetchedAt: timestamptz('last_fetched_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check(
      'channel_candidates_decision_check',
      sql`${table.decision} IN ('pass', 'review', 'reject')`,
    ),
  ],
)

/** 채널의 최근 업로드(RecentVideo 기준 + 소속 채널 FK) */
export const channelVideos = discoverySchema.table(
  'channel_videos',
  {
    videoId: text('video_id').primaryKey(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelCandidates.channelId, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    publishedAt: timestamptz('published_at'),
    thumbnailUrl: text('thumbnail_url'),
    lastFetchedAt: timestamptz('last_fetched_at').notNull().defaultNow(),
  },
  (table) => [
    index('channel_videos_channel_published_idx').on(table.channelId, table.publishedAt.desc()),
  ],
)

/** 실행 상태. started는 종료가 기록되지 않은 실행(진행 중이거나 강제 종료·종료 기록 실패로 종료 미확인) */
export const RUN_STATUSES = ['started', 'succeeded', 'failed'] as const

/** 실패한 단계: 검색(search.list) → 상세(channels.list) → 1차 필터 → 후보 저장 */
export const RUN_FAILURE_STAGES = ['search', 'channels', 'evaluate', 'save'] as const

/** 출력해도 안전한 실패 분류(원본 예외·응답·URI·키는 저장하지 않는다) */
export const RUN_FAILURE_CODES = [
  'raw_log_save_failed',
  'quota_exceeded',
  'youtube_api_error',
  'db_write_failed',
  'unexpected',
] as const

/**
 * 수동 discovery:fetch 실행 기록(실행마다 1행). 건수 컬럼의 null은 확인하지 못한 값이고 0은 확인한 0이다.
 * 채널 ID 목록·원본 예외·응답 본문은 저장하지 않는다.
 */
export const runs = discoverySchema.table(
  'runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    query: text('query').notNull(),
    status: text('status').$type<RunStatus>().notNull().default('started'),
    startedAt: timestamptz('started_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
    /** search.list 원시 결과 수 */
    searchCount: integer('search_count'),
    /** 검색 결과의 고유 채널 ID 수 */
    uniqueChannelCount: integer('unique_channel_count'),
    /** channels.list 상세 응답으로 1차 필터를 거친 채널 수 */
    evaluatedCount: integer('evaluated_count'),
    /** 이 실행의 트랜잭션이 실제로 삽입한 후보 수 */
    insertedCount: integer('inserted_count'),
    /** 기존 후보를 갱신한 수 */
    updatedCount: integer('updated_count'),
    /** 저장된 행이 더 최근 수집본이라 갱신하지 않은 수 */
    skippedCount: integer('skipped_count'),
    /** 성공 시 CLI가 출력한 추정 쿼터 */
    estimatedQuotaUnits: integer('estimated_quota_units'),
    failureStage: text('failure_stage').$type<RunFailureStage>(),
    failureCode: text('failure_code').$type<RunFailureCode>(),
  },
  (table) => [
    check('runs_status_check', sql`${table.status} IN (${inList(RUN_STATUSES)})`),
    check(
      'runs_failure_stage_check',
      sql`${table.failureStage} IS NULL OR ${table.failureStage} IN (${inList(RUN_FAILURE_STAGES)})`,
    ),
    check(
      'runs_failure_code_check',
      sql`${table.failureCode} IS NULL OR ${table.failureCode} IN (${inList(RUN_FAILURE_CODES)})`,
    ),
    check(
      'runs_counts_check',
      sql`${table.searchCount} >= 0 AND ${table.uniqueChannelCount} >= 0 AND ${table.evaluatedCount} >= 0
        AND ${table.insertedCount} >= 0 AND ${table.updatedCount} >= 0 AND ${table.skippedCount} >= 0
        AND ${table.estimatedQuotaUnits} >= 0`,
    ),
    // 상태별 필수·금지 필드: 시작은 종료 정보 없음, 성공은 모든 건수 확인·실패 정보 없음, 실패는 단계·코드 필수
    check(
      'runs_state_check',
      sql`(${table.status} = 'started' AND ${table.finishedAt} IS NULL
          AND ${table.failureStage} IS NULL AND ${table.failureCode} IS NULL)
        OR (${table.status} = 'succeeded' AND ${table.finishedAt} IS NOT NULL
          AND ${table.failureStage} IS NULL AND ${table.failureCode} IS NULL
          AND ${table.searchCount} IS NOT NULL AND ${table.uniqueChannelCount} IS NOT NULL
          AND ${table.evaluatedCount} IS NOT NULL AND ${table.insertedCount} IS NOT NULL
          AND ${table.updatedCount} IS NOT NULL AND ${table.skippedCount} IS NOT NULL
          AND ${table.estimatedQuotaUnits} IS NOT NULL)
        OR (${table.status} = 'failed' AND ${table.finishedAt} IS NOT NULL
          AND ${table.failureStage} IS NOT NULL AND ${table.failureCode} IS NOT NULL
          AND ${table.insertedCount} IS NULL AND ${table.updatedCount} IS NULL
          AND ${table.skippedCount} IS NULL AND ${table.estimatedQuotaUnits} IS NULL)`,
    ),
  ],
)

/** 상태별 허용 사유 SQL 조건: (status = 'approved' AND reason_code IN ('TOPIC_FIT')) OR ... */
const reasonMatchesStatus = sql.raw(
  Object.entries(HUMAN_REVIEW_REASONS)
    .map(
      ([status, codes]) =>
        `(status = '${status}' AND reason_code IN (${codes.map((c) => `'${c}'`).join(', ')}))`,
    )
    .join(' OR '),
)

/**
 * 관리자 판정 이력(append-only: 리포지토리는 INSERT만 한다). 후보 재수집·재평가는 이 테이블을 건드리지 않는다.
 * 최신 판정 = (created_at desc, id desc) 첫 행. id는 삽입 순서대로 증가해 같은 시각도 결정적으로 정렬된다.
 */
export const humanLabels = discoverySchema.table(
  'human_labels',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelCandidates.channelId),
    status: text('status').$type<HumanReviewStatus>().notNull(),
    reasonCode: text('reason_code').$type<HumanReviewReason>(),
    reasonText: text('reason_text'),
    reviewedBy: text('reviewed_by').notNull(),
    requestKey: uuid('request_key').notNull(),
    /** 승인 당시 채널 정보 사본(approved 판정만, 이후 고치지 않음). 사본 도입 전 승인 기록은 NULL */
    channelSnapshot: jsonb('channel_snapshot').$type<ChannelProfile>(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('human_labels_request_key_idx').on(table.requestKey),
    index('human_labels_channel_latest_idx').on(
      table.channelId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    check('human_labels_status_check', sql`${table.status} IN (${inList(HUMAN_REVIEW_STATUSES)})`),
    check(
      'human_labels_reason_code_check',
      sql`${table.reasonCode} IS NULL OR ${table.reasonCode} IN (${inList(HUMAN_REVIEW_REASON_CODES)})`,
    ),
    check(
      'human_labels_reason_check',
      sql`(${table.reasonCode} IS NOT NULL OR ${table.reasonText} IS NOT NULL)
        AND (${table.reasonText} IS NULL OR BTRIM(${table.reasonText}) <> '')
        AND (${table.reasonCode} IS NULL OR ${reasonMatchesStatus})`,
    ),
    check(
      'human_labels_channel_snapshot_check',
      sql`${table.channelSnapshot} IS NULL OR ${table.status} = 'approved'`,
    ),
  ],
)

function timestamptz(name: string) {
  return timestamp(name, { withTimezone: true })
}

/** 코드 상수 목록 → SQL IN 목록 리터럴(CHECK 제약용, 사용자 입력 아님) */
function inList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(', '))
}
