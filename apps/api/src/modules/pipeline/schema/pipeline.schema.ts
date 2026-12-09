// Postgres `pipeline` 스키마 테이블 정의(Drizzle). 마이그레이션 SQL은 drizzle-kit generate로 apps/api/drizzle/에 만든다.
import { JOB_KINDS, type JobKind, type JobParams } from '@aitube/job-contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'

export const pipelineSchema = pgSchema('pipeline')

const timestamptz = (name: string) => timestamp(name, { withTimezone: true })

/** 잡 상태. */
export const JOB_STATES = ['QUEUED'] as const
export type JobState = (typeof JOB_STATES)[number]

/**
 * 배열을 SQL의 IN 리스트로 바꾼다.
 * ex) ['transcribe', 'summarize'] => IN ('transcribe', 'summarize')
 */
const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '))

/**
 * 파이프라인 잡(상태의 원천). job_key는 결정적(같은 영상·모델이면 같은 키)이고 BullMQ jobId로 쓰므로 콜론이 없다.
 * params는 @aitube/job-contracts 스키마로 검증한 값만 저장한다.
 */
export const jobs = pipelineSchema.table(
  'jobs',
  {
    jobKey: text('job_key').primaryKey(),
    kind: text('kind').$type<JobKind>().notNull(),
    videoId: text('video_id').notNull(),
    params: jsonb('params').$type<JobParams>().notNull(),
    state: text('state').$type<JobState>().notNull().default('QUEUED'),
    generation: integer('generation').notNull().default(1),
    attempt: integer('attempt').notNull().default(0),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check('jobs_job_key_check', sql`STRPOS(${table.jobKey}, ':') = 0`),
    check('jobs_kind_check', sql`${table.kind} IN (${inList(JOB_KINDS)})`),
    check('jobs_video_id_check', sql`${table.videoId} ~ '^[A-Za-z0-9_-]{11}$'`),
    check('jobs_state_check', sql`${table.state} IN (${inList(JOB_STATES)})`),
    check('jobs_generation_check', sql`${table.generation} >= 1`),
    check('jobs_attempt_check', sql`${table.attempt} >= 0`),
  ],
)

/**
 * 큐 발행 대기열(Outbox). 잡을 새로 만든 트랜잭션에서 함께 1행을 쓰고, 커밋 뒤 relay가 읽어 발행한 다음 relayed_at을 채운다.
 * 행에는 식별자(job_key·generation)만 둔다.
 * 미발행 행 부분 인덱스: relay 폴링(`WHERE relayed_at IS NULL ORDER BY id`)이 발행된 행이 쌓여도 미발행 행만 읽는다.
 */
export const dispatchOutbox = pipelineSchema.table(
  'dispatch_outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    jobKey: text('job_key')
      .notNull()
      .references(() => jobs.jobKey),
    generation: integer('generation').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    relayedAt: timestamptz('relayed_at'),
  },
  (table) => [
    index('dispatch_outbox_pending_idx').on(table.id).where(sql`${table.relayedAt} IS NULL`),
  ],
)
