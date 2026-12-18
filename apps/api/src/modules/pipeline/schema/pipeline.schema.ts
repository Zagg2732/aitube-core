// Postgres `pipeline` 스키마 테이블 정의(Drizzle). 마이그레이션 SQL은 drizzle-kit generate로 apps/api/drizzle/에 만든다.
import type { TranscriptRepetition } from '@aitube/contracts'
import {
  CLASSIFICATION_CATEGORIES,
  type ClassificationResult,
  type ClassifyJobParams,
  classificationDecisionSchema,
  JOB_FAILURE_KINDS,
  JOB_FAILURE_STAGES,
  JOB_KEY_MAX_LENGTH,
  type JobFailureKind,
  type JobFailureStage,
  type JobKind,
  MODEL_NAME_MAX_LENGTH,
  type NormalizedSummary,
  type NormalizedTranscript,
  SUMMARY_MODEL_ENCODED_MAX_LENGTH,
  type SummarizeJobParams,
  type TranscribeJobParams,
} from '@aitube/job-contracts'
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm'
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

export type JobState = (typeof JOB_STATES)[number]
export type PipelineJobKind = (typeof PIPELINE_JOB_KINDS)[number]
type PipelineJobParams = TranscribeJobParams | SummarizeJobParams | ClassifyJobParams

/** params CHECK가 대조하는 jobs 열 */
interface JobParamsColumns {
  jobKey: SQLWrapper
  videoId: SQLWrapper
  params: SQLWrapper
}

const PIPELINE_JOB_KINDS = [
  'transcribe',
  'summarize',
  'classify',
] as const satisfies readonly JobKind[]

export const pipelineSchema = pgSchema('pipeline')

/**
 * 잡 상태. QUEUED = 실행 대기, RUNNING = 워커가 lease를 받아 실행 중, COMPLETED = complete가 결과·영수증을 기록함(종료),
 * FAILED = 영구 실패(fail)나 claim 시도 상한으로 끝남(종료, 운영자 재시도 CLI jobs:retry만 새 세대 QUEUED로 되돌린다),
 * CANCELLED = 채널 승인 취소로 대기(QUEUED) 중에 취소됨(종료, claim하지 않는다. 재시도·재전사·재승인 수집이 새 세대 QUEUED로 되돌린다).
 */
export const JOB_STATES = ['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const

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
 * params는 잡 종류의 @aitube/job-contracts 파라미터 계약과 같은 형태만 저장된다(jobs_params_check).
 * claim 응답과 outbox 발행은 이 제약을 믿고 다시 파싱하지 않는다.
 */
export const jobs = pipelineSchema.table(
  'jobs',
  {
    jobKey: text('job_key').primaryKey(),
    kind: text('kind').$type<PipelineJobKind>().notNull(),
    videoId: text('video_id').notNull(),
    params: jsonb('params').$type<PipelineJobParams>().notNull(),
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
    /** FAILED의 실패 kind(@aitube/job-contracts JOB_FAILURE_KINDS). 오류 원문은 저장하지 않는다 */
    failureKind: text('failure_kind').$type<JobFailureKind>(),
    /** FAILED의 실패 단계(JOB_FAILURE_STAGES). 단계 없는 실패(입력 거절·시도 상한)는 NULL */
    failureStage: text('failure_stage').$type<JobFailureStage>(),
    failedAt: timestamptz('failed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    // 생성되는 잡 키 형식의 문자만 허용한다. 큐 계약(콜론·공백 없음, 200자 이하)보다 좁다
    check(
      'jobs_job_key_check',
      sql`${table.jobKey} ~ '^[A-Za-z0-9._%-]+$' AND CHAR_LENGTH(${table.jobKey}) <= ${sql.raw(String(JOB_KEY_MAX_LENGTH))}`,
    ),
    check('jobs_kind_check', sql`${table.kind} IN (${inList(PIPELINE_JOB_KINDS)})`),
    check('jobs_video_id_check', sql`${table.videoId} ~ '^[A-Za-z0-9_-]{11}$'`),
    check(
      'jobs_params_check',
      sql`CASE WHEN JSONB_TYPEOF(${table.params}) <> 'object' THEN FALSE WHEN ${table.kind} = 'transcribe' THEN ${transcribeParamsCheck(table)} WHEN ${table.kind} = 'summarize' THEN ${summarizeParamsCheck(table)} WHEN ${table.kind} = 'classify' THEN ${classifyParamsCheck(table)} ELSE FALSE END`,
    ),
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
    // FAILED면 lease를 정리하고 실패 kind·시각을 남긴다. epoch·claimed_at은 이력으로 남긴다
    check(
      'jobs_failed_check',
      sql`${table.state} <> 'FAILED' OR (${table.leaseTokenHash} IS NULL AND ${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL AND ${table.deadlineAt} IS NULL AND ${table.failureKind} IS NOT NULL AND ${table.failedAt} IS NOT NULL)`,
    ),
    // CANCELLED는 대기(QUEUED, lease 없음)에서만 바뀌므로 lease가 없다
    check(
      'jobs_cancelled_lease_check',
      sql`${table.state} <> 'CANCELLED' OR (${table.leaseTokenHash} IS NULL AND ${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL AND ${table.deadlineAt} IS NULL)`,
    ),
    // FAILED가 아니면 실패 기록이 없다(재시도가 지운다)
    check(
      'jobs_failure_cleared_check',
      sql`${table.state} = 'FAILED' OR (${table.failureKind} IS NULL AND ${table.failureStage} IS NULL AND ${table.failedAt} IS NULL)`,
    ),
    // NULL IN (…)은 NULL이라 CHECK를 통과한다: 값이 있을 때만 목록을 강제한다
    check('jobs_failure_kind_check', sql`${table.failureKind} IN (${inList(JOB_FAILURE_KINDS)})`),
    check(
      'jobs_failure_stage_check',
      sql`${table.failureStage} IN (${inList(JOB_FAILURE_STAGES)})`,
    ),
  ],
)

/**
 * 큐 발행 대기열(Outbox). 잡을 새로 만든 트랜잭션에서 함께 1행을 쓰고, 커밋 뒤 relay가 읽어 발행한 다음 relayed_at을 채운다.
 * 행에는 식별자(job_key·generation)만 둔다. job_key는 jobs FK라 jobs 제약을, generation은 아래 CHECK로 큐 페이로드 계약을 지킨다.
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
    check('dispatch_outbox_generation_check', sql`${table.generation} >= 1`),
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
    check('pipeline_settings_summary_model_check', summaryModelCheck(table.summaryModel)),
  ],
)

/**
 * 전사 리비전(불변: 저장소에 UPDATE·DELETE 경로가 없다). complete 1건이 1행을 만든다.
 * transcript는 정규화한 전사 전체(@aitube/job-contracts NormalizedTranscript, 시각은 정수 ms)다. 세그먼트 행 분해는 청킹(26)에서 파생한다.
 * worker_id·whisper_model로 어느 기기·모델이 만든 결과인지 남긴다.
 * repetition은 complete가 감지한 반복 구간(domain/transcript-repetition.ts)이고 정상 전사는 NULL이다. 값이 있으면 요약 잡을 만들지 않았다.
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
    repetition: jsonb('repetition').$type<TranscriptRepetition>(),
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

/** 분류 리비전은 승인된 complete마다 추가하며 이후 수정하지 않는다. */
export const classificationRevisions = pipelineSchema.table(
  'classification_revisions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    jobKey: text('job_key')
      .notNull()
      .references(() => jobs.jobKey),
    generation: integer('generation').notNull(),
    leaseEpoch: integer('lease_epoch').notNull(),
    videoId: text('video_id').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    category: text('category').$type<ClassificationResult['category']>().notNull(),
    runnerUp: text('runner_up').$type<ClassificationResult['category']>(),
    confidence: text('confidence').$type<ClassificationResult['confidence']>().notNull(),
    reason: text('reason').notNull(),
    digest: text('digest').notNull(),
    workerId: text('worker_id')
      .notNull()
      .references(() => workers.workerId),
    createdAt: timestamptz('created_at').notNull(),
  },
  (table) => [
    unique('classification_revisions_job_generation_unique').on(table.jobKey, table.generation),
    index('classification_revisions_video_id_idx').on(table.videoId),
    check('classification_revisions_digest_check', sql`${table.digest} ~ '^[0-9a-f]{64}$'`),
    check(
      'classification_revisions_category_check',
      sql`${table.category} IN (${inList(CLASSIFICATION_CATEGORIES)})`,
    ),
    check(
      'classification_revisions_runner_up_check',
      sql`${table.runnerUp} IN (${inList(CLASSIFICATION_CATEGORIES)}) AND ${table.runnerUp} <> ${table.category}`,
    ),
    check(
      'classification_revisions_confidence_check',
      sql`${table.confidence} IN (${inList(classificationDecisionSchema.shape.confidence.options)})`,
    ),
    check('classification_revisions_model_check', summaryModelCheck(table.model)),
    check('classification_revisions_prompt_version_check', sql`${table.promptVersion} <> ''`),
    check('classification_revisions_reason_check', sql`BTRIM(${table.reason}) <> ''`),
  ],
)

/**
 * 완료 영수증: 잡·세대마다 1행. complete 재전송(커밋 뒤 응답 유실)에 같은 세대·epoch·토큰·digest면 이 행을 그대로 다시 돌려준다.
 * lease 토큰은 SHA-256 해시만 둔다. 전사·요약·분류 리비전 ID 중 정확히 하나만 채운다.
 * complete 응답은 이 행을 그대로 내보내므로 세대·epoch도 영수증 계약(1 이상)을 CHECK로 지킨다.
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
    classificationRevisionId: bigint('classification_revision_id', { mode: 'number' })
      .unique('completion_receipts_classification_revision_id_unique')
      .references(() => classificationRevisions.id),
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
      sql`NUM_NONNULLS(${table.revisionId}, ${table.summaryRevisionId}, ${table.classificationRevisionId}) = 1`,
    ),
    check('completion_receipts_generation_check', sql`${table.generation} >= 1`),
    check('completion_receipts_lease_epoch_check', sql`${table.leaseEpoch} >= 1`),
  ],
)

function timestamptz(name: string) {
  return timestamp(name, { withTimezone: true })
}

/**
 * 배열을 SQL의 IN 리스트로 바꾼다.
 * ex) ['transcribe', 'summarize'] => IN ('transcribe', 'summarize')
 */
function inList(values: readonly string[]): SQL {
  return sql.raw(values.map((value) => `'${value}'`).join(', '))
}

/**
 * 요약 모델 이름 계약(@aitube/job-contracts summaryModelSchema): SUMMARY_MODEL_PATTERN, 64자 이하,
 * encodeURIComponent 뒤 112자 이하. 패턴의 문자 중 인코딩되는 것은 `:`(%3A)·`/`(%2F)뿐이다.
 */
function summaryModelCheck(model: SQLWrapper): SQL {
  return sql`${model} ~ '^[A-Za-z0-9]+([._:/-][A-Za-z0-9]+)*$' AND CHAR_LENGTH(${model}) <= ${sql.raw(String(MODEL_NAME_MAX_LENGTH))} AND CHAR_LENGTH(REPLACE(REPLACE(${model}, ':', '%3A'), '/', '%2F')) <= ${sql.raw(String(SUMMARY_MODEL_ENCODED_MAX_LENGTH))}`
}

/**
 * transcribe params 계약(transcribeJobParamsSchema): 키는 videoId·whisperModel뿐, videoId = video_id, whisperModel은 패턴·64자 이하.
 * 키가 없으면 비교식이 NULL이 되어 CHECK를 통과하므로 `?&`로 먼저 확인한다. job_key 접두사로 종류를 고정한다.
 */
function transcribeParamsCheck(columns: JobParamsColumns): SQL {
  const { jobKey, videoId, params } = columns
  return sql`(${params} ?& ARRAY['videoId', 'whisperModel'] AND ${params} - ARRAY['videoId', 'whisperModel'] = '{}'::JSONB AND ${params} -> 'videoId' = TO_JSONB(${videoId}) AND JSONB_TYPEOF(${params} -> 'whisperModel') = 'string' AND (${params} ->> 'whisperModel') ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND CHAR_LENGTH(${params} ->> 'whisperModel') <= ${sql.raw(String(MODEL_NAME_MAX_LENGTH))} AND STRPOS(${jobKey}, 'transcribe-') = 1)`
}

/**
 * summarize params 계약(summarizeJobParamsSchema): 키는 videoId·transcriptJobKey·summaryModel뿐, videoId = video_id,
 * transcriptJobKey는 같은 영상의 전사 키 형식·200자 이하, summaryModel은 요약 모델 계약. job_key 접두사로 종류를 고정한다.
 */
function summarizeParamsCheck(columns: JobParamsColumns): SQL {
  const { jobKey, videoId, params } = columns
  return sql`(${params} ?& ARRAY['videoId', 'transcriptJobKey', 'summaryModel'] AND ${params} - ARRAY['videoId', 'transcriptJobKey', 'summaryModel'] = '{}'::JSONB AND ${params} -> 'videoId' = TO_JSONB(${videoId}) AND JSONB_TYPEOF(${params} -> 'transcriptJobKey') = 'string' AND (${params} ->> 'transcriptJobKey') ~ '^transcribe-[A-Za-z0-9_-]{11}-[a-z0-9]+([._-][a-z0-9]+)*$' AND CHAR_LENGTH(${params} ->> 'transcriptJobKey') <= ${sql.raw(String(JOB_KEY_MAX_LENGTH))} AND STRPOS(${params} ->> 'transcriptJobKey', 'transcribe-' || ${videoId} || '-') = 1 AND JSONB_TYPEOF(${params} -> 'summaryModel') = 'string' AND ${summaryModelCheck(sql`(${params} ->> 'summaryModel')`)} AND STRPOS(${jobKey}, 'summarize-') = 1)`
}

/** 분류 잡 키는 영상 ID와 요약 모델 계약을 따르는 분류 모델 이름으로 결정된다. */
function classifyParamsCheck(columns: JobParamsColumns): SQL {
  const { jobKey, videoId, params } = columns
  const classificationModel = sql`(${params} ->> 'classificationModel')`
  return sql`(${params} ?& ARRAY['videoId', 'classificationModel'] AND ${params} - ARRAY['videoId', 'classificationModel'] = '{}'::JSONB AND ${params} -> 'videoId' = TO_JSONB(${videoId}) AND JSONB_TYPEOF(${params} -> 'classificationModel') = 'string' AND ${summaryModelCheck(classificationModel)} AND ${jobKey} = 'classify-' || ${videoId} || '-' || REPLACE(REPLACE(${classificationModel}, ':', '%3A'), '/', '%2F'))`
}
