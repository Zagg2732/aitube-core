// Postgres `pipeline` 스키마 테이블 정의(Drizzle). 마이그레이션 SQL은 drizzle-kit generate로 apps/api/drizzle/에 만든다.
import {
  JOB_KINDS,
  type JobKind,
  type JobParams,
  type NormalizedSummary,
  type NormalizedTranscript,
} from '@aitube/job-contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core'

export const pipelineSchema = pgSchema('pipeline')

const timestamptz = (name: string) => timestamp(name, { withTimezone: true })

/**
 * 잡 상태. QUEUED = 실행 대기, RUNNING = 워커가 lease를 받아 실행 중, COMPLETED = complete가 결과·영수증을 기록함(종료).
 * 실패 상태는 19 이후.
 */
export const JOB_STATES = ['QUEUED', 'RUNNING', 'COMPLETED'] as const
export type JobState = (typeof JOB_STATES)[number]

/**
 * 배열을 SQL의 IN 리스트로 바꾼다.
 * ex) ['transcribe', 'summarize'] => IN ('transcribe', 'summarize')
 */
const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '))

/**
 * 등록된 워커(내부 API 인증). 토큰 원문은 저장하지 않고 SHA-256 해시(hex)만 둔다. 원문은 등록 CLI가 한 번만 출력한다.
 * 폐기는 행을 지우지 않고 enabled = FALSE·revoked_at을 기록한다(lease_owner 참조 유지).
 */
export const workers = pipelineSchema.table(
  'workers',
  {
    workerId: text('worker_id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique('workers_token_hash_unique'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    revokedAt: timestamptz('revoked_at'),
  },
  (table) => [
    check('workers_worker_id_check', sql`${table.workerId} ~ '^[a-z0-9][a-z0-9-]{0,62}$'`),
    check('workers_token_hash_check', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('workers_revoked_check', sql`${table.enabled} = (${table.revokedAt} IS NULL)`),
  ],
)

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
    /** claim(200)마다 1씩 오르는 fencing 번호. 늦은 워커의 요청을 거절하는 기준 */
    leaseEpoch: integer('lease_epoch').notNull().default(0),
    /** 현재 lease 토큰의 SHA-256(hex). 원문은 claim 응답에서 한 번만 준다 */
    leaseTokenHash: text('lease_token_hash'),
    leaseOwner: text('lease_owner').references(() => workers.workerId),
    /** heartbeat로 연장되는 lease 만료 시각(절대 기한을 넘지 않음) */
    leaseExpiresAt: timestamptz('lease_expires_at'),
    /** claim 때 정하는 절대 기한(연장 불가) */
    deadlineAt: timestamptz('deadline_at'),
    claimedAt: timestamptz('claimed_at'),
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
    check('jobs_lease_epoch_check', sql`${table.leaseEpoch} >= 0`),
    check(
      'jobs_lease_token_hash_check',
      sql`${table.leaseTokenHash} IS NULL OR ${table.leaseTokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
    // RUNNING이면 lease 정보가 모두 있어야 한다(소유자·토큰 없는 실행 상태 금지)
    check(
      'jobs_running_lease_check',
      sql`${table.state} <> 'RUNNING' OR (${table.leaseTokenHash} IS NOT NULL AND ${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL AND ${table.deadlineAt} IS NOT NULL AND ${table.claimedAt} IS NOT NULL)`,
    ),
    // COMPLETED면 lease를 정리한다(끝난 잡에 유효한 토큰·소유자·만료가 남지 않게). epoch·claimed_at은 이력으로 남긴다
    check(
      'jobs_completed_lease_check',
      sql`${table.state} <> 'COMPLETED' OR (${table.leaseTokenHash} IS NULL AND ${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL AND ${table.deadlineAt} IS NULL)`,
    ),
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

/**
 * 파이프라인 설정(단일 행, id = 1). 마이그레이션 0006이 기본값 행을 넣고 CLI(settings:summary-model)만 바꾼다.
 * summary_model: 전사 완료 때 만드는 summarize 잡의 요약 모델. 바꾸면 그 뒤 만들어지는 요약 잡부터 적용된다.
 */
export const pipelineSettings = pipelineSchema.table(
  'pipeline_settings',
  {
    id: smallint('id').primaryKey().default(1),
    summaryModel: text('summary_model').notNull(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check('pipeline_settings_singleton_check', sql`${table.id} = 1`),
    // @aitube/job-contracts SUMMARY_MODEL_PATTERN·MODEL_NAME_MAX_LENGTH와 같다
    check(
      'pipeline_settings_summary_model_check',
      sql`${table.summaryModel} ~ '^[A-Za-z0-9]+([._:/-][A-Za-z0-9]+)*$' AND CHAR_LENGTH(${table.summaryModel}) <= 64`,
    ),
  ],
)

/**
 * 전사 리비전(불변: 저장소에 UPDATE·DELETE 경로가 없다). complete 1건이 1행을 만든다.
 * transcript는 정규화한 전사 전체(@aitube/job-contracts NormalizedTranscript, 시각은 정수 ms)다. 세그먼트 행 분해는 청킹(26)에서 파생한다.
 * worker_id·whisper_model로 어느 기기·모델이 만든 결과인지 남긴다.
 */
export const transcriptRevisions = pipelineSchema.table(
  'transcript_revisions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    jobKey: text('job_key')
      .notNull()
      .references(() => jobs.jobKey),
    generation: integer('generation').notNull(),
    leaseEpoch: integer('lease_epoch').notNull(),
    videoId: text('video_id').notNull(),
    whisperModel: text('whisper_model').notNull(),
    language: text('language').notNull(),
    transcript: jsonb('transcript').$type<NormalizedTranscript>().notNull(),
    digest: text('digest').notNull(),
    workerId: text('worker_id')
      .notNull()
      .references(() => workers.workerId),
    createdAt: timestamptz('created_at').notNull(),
  },
  (table) => [
    unique('transcript_revisions_job_generation_unique').on(table.jobKey, table.generation),
    index('transcript_revisions_video_id_idx').on(table.videoId),
    check('transcript_revisions_digest_check', sql`${table.digest} ~ '^[0-9a-f]{64}$'`),
  ],
)

/**
 * 요약 리비전(불변: 저장소에 UPDATE·DELETE 경로가 없다). summarize complete 1건이 1행을 만든다.
 * summary는 정규화한 요약 전체(@aitube/job-contracts NormalizedSummary, createdAtMs 포함)다.
 * worker_id·summary_model로 어느 기기·모델이 만든 결과인지 남긴다.
 */
export const summaryRevisions = pipelineSchema.table(
  'summary_revisions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    jobKey: text('job_key')
      .notNull()
      .references(() => jobs.jobKey),
    generation: integer('generation').notNull(),
    leaseEpoch: integer('lease_epoch').notNull(),
    videoId: text('video_id').notNull(),
    summaryModel: text('summary_model').notNull(),
    summary: jsonb('summary').$type<NormalizedSummary>().notNull(),
    digest: text('digest').notNull(),
    workerId: text('worker_id')
      .notNull()
      .references(() => workers.workerId),
    createdAt: timestamptz('created_at').notNull(),
  },
  (table) => [
    unique('summary_revisions_job_generation_unique').on(table.jobKey, table.generation),
    index('summary_revisions_video_id_idx').on(table.videoId),
    check('summary_revisions_digest_check', sql`${table.digest} ~ '^[0-9a-f]{64}$'`),
  ],
)

/**
 * 완료 영수증: 잡·세대마다 1행. complete 재전송(커밋 뒤 응답 유실)에 같은 세대·epoch·토큰·digest면 이 행을 그대로 다시 돌려준다.
 * lease 토큰은 SHA-256 해시만 둔다. revision_id(전사)와 summary_revision_id(요약) 중 정확히 하나만 채운다.
 */
export const completionReceipts = pipelineSchema.table(
  'completion_receipts',
  {
    jobKey: text('job_key')
      .notNull()
      .references(() => jobs.jobKey),
    generation: integer('generation').notNull(),
    leaseEpoch: integer('lease_epoch').notNull(),
    leaseTokenHash: text('lease_token_hash').notNull(),
    digest: text('digest').notNull(),
    revisionId: bigint('revision_id', { mode: 'number' })
      .unique('completion_receipts_revision_id_unique')
      .references(() => transcriptRevisions.id),
    summaryRevisionId: bigint('summary_revision_id', { mode: 'number' })
      .unique('completion_receipts_summary_revision_id_unique')
      .references(() => summaryRevisions.id),
    completedAt: timestamptz('completed_at').notNull(),
  },
  (table) => [
    primaryKey({ name: 'completion_receipts_pkey', columns: [table.jobKey, table.generation] }),
    check(
      'completion_receipts_lease_token_hash_check',
      sql`${table.leaseTokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check('completion_receipts_digest_check', sql`${table.digest} ~ '^[0-9a-f]{64}$'`),
    check(
      'completion_receipts_revision_xor_check',
      sql`(${table.revisionId} IS NOT NULL) <> (${table.summaryRevisionId} IS NOT NULL)`,
    ),
  ],
)
