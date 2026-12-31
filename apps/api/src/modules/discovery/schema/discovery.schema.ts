// Postgres `discovery` 스키마 테이블 정의(Drizzle). 마이그레이션 SQL은 drizzle-kit generate로 apps/api/drizzle/에 만든다.
import type {
  ChannelCollectionFailureCode,
  ChannelCollectionReason,
  ChannelProfile,
  ChannelSignals,
  Decision,
  DiscoverySearchParams,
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
  CHANNEL_COLLECTION_FAILURE_CODES,
  CHANNEL_COLLECTION_REASONS,
  COLLECTION_RUN_STATES,
  COLLECTION_SCHEDULE_STATES,
  type CollectionRunState,
  type CollectionScheduleState,
  PERIODIC_ROUND_STATES,
  PERIODIC_ROUND_STOP_REASONS,
  type PeriodicRoundState,
  type PeriodicRoundStopReason,
} from '../domain/channel-collection.js'
import {
  HUMAN_REVIEW_REASON_CODES,
  HUMAN_REVIEW_REASONS,
  HUMAN_REVIEW_STATUSES,
} from '../domain/human-review.js'

export type RunStatus = (typeof RUN_STATUSES)[number]
export type RunFailureStage = (typeof RUN_FAILURE_STAGES)[number]
export type RunFailureCode = (typeof RUN_FAILURE_CODES)[number]
export type RunSearchParams = DiscoverySearchParams & { hasPageToken: boolean }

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
    searchParams: jsonb('search_params').$type<RunSearchParams>(),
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

/**
 * 2차 승인 뒤 5분 예약(승인 판정 1건 = 1행). 채널 수집 기능(channel_collections)을 시각이 되면 부르는 호출자일 뿐이다.
 * 승인 판정을 저장하는 트랜잭션이 scheduled로 만들고, 같은 채널의 다음 판정(재승인 포함)이 실행 전이면 skipped로 끝낸다.
 * ROLE=jobs 예약 실행기가 run_at이 지난 행을 한 번만 집어 fired로 바꾼 뒤 수집 기능을 부르고, 시작된 수집을 collection_id에 쓴다.
 * 수집 기능이 시작하지 않았으면(승인 상태 아님·같은 채널 수집 중) skipped다.
 */
export const collectionSchedules = discoverySchema.table(
  'collection_schedules',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelCandidates.channelId),
    approvalLabelId: bigint('approval_label_id', { mode: 'number' })
      .notNull()
      .references(() => humanLabels.id),
    state: text('state').$type<CollectionScheduleState>().notNull().default('scheduled'),
    /** 실행 예정 시각(승인 + COLLECTION_DELAY_MS) */
    runAt: timestamptz('run_at').notNull(),
    /** fired·skipped가 된 시각 */
    finishedAt: timestamptz('finished_at'),
    /** 이 예약이 시작한 수집 실행 */
    collectionId: bigint('collection_id', { mode: 'number' }).references(
      () => channelCollections.id,
    ),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('collection_schedules_approval_label_idx').on(table.approvalLabelId),
    index('collection_schedules_channel_idx').on(table.channelId),
    index('collection_schedules_due_idx').on(table.runAt).where(sql`${table.state} = 'scheduled'`),
    check(
      'collection_schedules_state_check',
      sql`${table.state} IN (${inList(COLLECTION_SCHEDULE_STATES)})`,
    ),
    check(
      'collection_schedules_finished_check',
      sql`(${table.state} = 'scheduled') = (${table.finishedAt} IS NULL)`,
    ),
    check(
      'collection_schedules_collection_check',
      sql`${table.collectionId} IS NULL OR ${table.state} = 'fired'`,
    ),
  ],
)

/**
 * 채널 수집 실행(채널 수집 기능 1번 = 1행). 승인 예약·수동 수집·정기 수집이 같은 기능을 부른다(reason).
 * 시작할 때 채널의 최신 판정이 승인인지 확인해 그 승인을 approval_label_id에 남기고 running으로 넣는다.
 * 채널당 running은 하나뿐이다(부분 UNIQUE). 영상 목록 조회·선별·저장·잡 생성 뒤 collected, 실패는 코드만 남기고 failed.
 * revoked_at: 채널의 최신 판정이 승인이 아닌 것으로 바뀐 시각(판정 저장 트랜잭션이 쓴다). 예약 실행기가 수집이 끝난 뒤
 * 이 채널 수집 영상의 대기(QUEUED) 잡을 취소하고(그사이 재승인됐으면 취소하지 않고) revocation_handled_at을 쓴다.
 */
export const channelCollections = discoverySchema.table(
  'channel_collections',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelCandidates.channelId),
    reason: text('reason').$type<ChannelCollectionReason>().notNull(),
    /** 시작할 때 채널의 최신 판정(승인) */
    approvalLabelId: bigint('approval_label_id', { mode: 'number' })
      .notNull()
      .references(() => humanLabels.id),
    state: text('state').$type<CollectionRunState>().notNull().default('running'),
    startedAt: timestamptz('started_at').notNull(),
    finishedAt: timestamptz('finished_at'),
    /** YouTube 호출을 다시 시도한 횟수 */
    retryCount: integer('retry_count').notNull().default(0),
    /** 실패 코드(failed만). 원본 오류·키는 저장하지 않는다 */
    failureCode: text('failure_code').$type<ChannelCollectionFailureCode>(),
    /** 고른 영상 수(collected만) */
    videoCount: integer('video_count'),
    /** 추정 쿼터(units, collected만) */
    quotaUnits: integer('quota_units'),
    /** 이번 수집에서 전사 잡이 새로 생긴 영상 수(collected만, 재대기·건너뜀 제외). 이 열이 생기기 전의 행은 NULL */
    newVideoCount: integer('new_video_count'),
    revokedAt: timestamptz('revoked_at'),
    revocationHandledAt: timestamptz('revocation_handled_at'),
    /** 정기 수집 회차(reason scheduled만). 이 열이 생기기 전의 정기 수집 행은 NULL */
    roundId: bigint('round_id', { mode: 'number' }).references(() => periodicCollectionRounds.id),
  },
  (table) => [
    index('channel_collections_channel_idx').on(table.channelId),
    index('channel_collections_round_idx').on(table.roundId),
    uniqueIndex('channel_collections_running_idx')
      .on(table.channelId)
      .where(sql`${table.state} = 'running'`),
    check(
      'channel_collections_reason_check',
      sql`${table.reason} IN (${inList(CHANNEL_COLLECTION_REASONS)})`,
    ),
    check(
      'channel_collections_state_check',
      sql`${table.state} IN (${inList(COLLECTION_RUN_STATES)})`,
    ),
    check(
      'channel_collections_failure_code_check',
      sql`${table.failureCode} IS NULL OR ${table.failureCode} IN (${inList(CHANNEL_COLLECTION_FAILURE_CODES)})`,
    ),
    check(
      'channel_collections_counts_check',
      sql`${table.retryCount} >= 0 AND ${table.videoCount} >= 0 AND ${table.quotaUnits} >= 0`,
    ),
    // 수집 중만 끝난 시각이 없고, 실패만 코드가 있고, 완료만 건수가 있다
    check(
      'channel_collections_state_fields_check',
      sql`(${table.state} = 'running') = (${table.finishedAt} IS NULL)
        AND (${table.state} = 'failed') = (${table.failureCode} IS NOT NULL)
        AND (${table.state} = 'collected') = (${table.videoCount} IS NOT NULL AND ${table.quotaUnits} IS NOT NULL)`,
    ),
    // 새 영상 수는 완료만 갖는다(열 추가 전 완료 행이 NULL이라 완료 ⇒ 값 있음은 코드 경로가 보장한다)
    check(
      'channel_collections_new_video_count_check',
      sql`${table.newVideoCount} IS NULL OR (${table.newVideoCount} >= 0 AND ${table.state} = 'collected')`,
    ),
    check(
      'channel_collections_revocation_check',
      sql`${table.revocationHandledAt} IS NULL OR ${table.revokedAt} IS NOT NULL`,
    ),
    check(
      'channel_collections_round_check',
      sql`${table.roundId} IS NULL OR ${table.reason} = 'scheduled'`,
    ),
  ],
)

/**
 * 승인 채널 정기 수집의 마지막 회차(단일 행 id = 1). RPT-1a부터 쓰지 않는다(회차는 periodic_collection_rounds).
 * 배포 중 남은 옛 jobs 프로세스가 쓰므로 바로 지우지 않는다(삭제는 백로그).
 */
export const periodicCollectionSchedule = discoverySchema.table(
  'periodic_collection_schedule',
  {
    id: integer('id').primaryKey(),
    /** 마지막으로 시작한 회차의 예정 시각. 아직 돌린 적 없으면 NULL */
    lastSlotAt: timestamptz('last_slot_at'),
  },
  (table) => [check('periodic_collection_schedule_singleton_check', sql`${table.id} = 1`)],
)

/**
 * 승인 채널 정기 수집 회차(예정 시각마다 한 행). ROLE=jobs 정기 수집 실행기가 회차를 맡을 때 claimed로 넣고(slot_at UNIQUE라
 * 프로세스·재시작에 걸쳐 한 번만), 끝나면 결과 수와 종료 사유로 finished를 쓴다. 맡을 때 마지막 회차 행과 이번 회차 사이의
 * 예정 시각은 missed로 함께 넣는다. 맡은 뒤 프로세스가 죽으면 claimed로 남는다(중단 판정은 claimed_at으로 읽는 쪽이 한다).
 */
export const periodicCollectionRounds = discoverySchema.table(
  'periodic_collection_rounds',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** 예정 시각(Asia/Seoul 정각) */
    slotAt: timestamptz('slot_at').notNull(),
    state: text('state').$type<PeriodicRoundState>().notNull(),
    /** 맡은 시각(서버 시계). missed만 NULL */
    claimedAt: timestamptz('claimed_at'),
    /** 맡을 때 읽은 승인 채널 수. missed만 NULL */
    plannedChannelCount: integer('planned_channel_count'),
    finishedAt: timestamptz('finished_at'),
    stopReason: text('stop_reason').$type<PeriodicRoundStopReason>(),
    /** 결과 수(finished만): 완료·실패·건너뜀 채널, 새 잡·재대기 잡, 완료 채널 기준 추정 쿼터 */
    collectedChannelCount: integer('collected_channel_count'),
    failedChannelCount: integer('failed_channel_count'),
    skippedChannelCount: integer('skipped_channel_count'),
    createdJobCount: integer('created_job_count'),
    requeuedJobCount: integer('requeued_job_count'),
    quotaUnits: integer('quota_units'),
  },
  (table) => [
    uniqueIndex('periodic_collection_rounds_slot_idx').on(table.slotAt),
    check(
      'periodic_collection_rounds_state_check',
      sql`${table.state} IN (${inList(PERIODIC_ROUND_STATES)})`,
    ),
    check(
      'periodic_collection_rounds_stop_reason_check',
      sql`${table.stopReason} IS NULL OR ${table.stopReason} IN (${inList(PERIODIC_ROUND_STOP_REASONS)})`,
    ),
    check(
      'periodic_collection_rounds_counts_check',
      sql`${table.plannedChannelCount} >= 0 AND ${table.collectedChannelCount} >= 0
        AND ${table.failedChannelCount} >= 0 AND ${table.skippedChannelCount} >= 0
        AND ${table.createdJobCount} >= 0 AND ${table.requeuedJobCount} >= 0 AND ${table.quotaUnits} >= 0`,
    ),
    // missed만 맡은 시각·계획 수가 없다. finished는 끝난 시각·종료 사유·결과 수 7개가 모두 있고, 그 밖(claimed·missed)은 모두 없다
    check(
      'periodic_collection_rounds_state_fields_check',
      sql`(${table.state} = 'missed') = (${table.claimedAt} IS NULL)
        AND (${table.claimedAt} IS NULL) = (${table.plannedChannelCount} IS NULL)
        AND num_nonnulls(${table.finishedAt}, ${table.stopReason}, ${table.collectedChannelCount},
          ${table.failedChannelCount}, ${table.skippedChannelCount}, ${table.createdJobCount},
          ${table.requeuedJobCount}, ${table.quotaUnits}) = CASE WHEN ${table.state} = 'finished' THEN 8 ELSE 0 END`,
    ),
  ],
)

/**
 * 2차 승인 채널에서 수집한 영상(심사용 최근 10편 channel_videos와 따로 둔다: 심사 화면이 바뀌지 않게).
 * 키 video_id. 재승인 수집이 같은 영상을 다시 고르면 표시 값과 collection_id를 마지막 수집으로 덮는다.
 * 통계(view·like·comment, stats_fetched_at)는 수집 때 videos.list로 받은 수집 시점 값이다(정기 갱신 값은 catalog.video_stats).
 * 이 칸이 생기기 전에 수집한 행은 NULL이다.
 */
export const collectedVideos = discoverySchema.table(
  'collected_videos',
  {
    videoId: text('video_id').primaryKey(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelCandidates.channelId),
    collectionId: bigint('collection_id', { mode: 'number' })
      .notNull()
      .references(() => channelCollections.id),
    title: text('title').notNull(),
    description: text('description').notNull(),
    publishedAt: timestamptz('published_at').notNull(),
    thumbnailUrl: text('thumbnail_url'),
    durationSeconds: integer('duration_seconds').notNull(),
    collectedAt: timestamptz('collected_at').notNull(),
    // 통계 3칸: 영상 수집 시점에 YouTube videos.list statistics로 받은 값(스냅샷). 정기 갱신 최신 값은 catalog.video_stats.
    // 숨긴 값과 이 칸 도입 전 수집 행은 NULL
    viewCount: bigint('view_count', { mode: 'bigint' }),
    likeCount: bigint('like_count', { mode: 'bigint' }),
    commentCount: bigint('comment_count', { mode: 'bigint' }),
    /** 위 수집 시점 통계를 받은 시각(videos.list 원본 로그 fetchedAt) */
    statsFetchedAt: timestamptz('stats_fetched_at'),
  },
  (table) => [
    index('collected_videos_channel_idx').on(table.channelId),
    check('collected_videos_duration_check', sql`${table.durationSeconds} > 0`),
  ],
)

function timestamptz(name: string) {
  return timestamp(name, { withTimezone: true })
}

/** 코드 상수 목록 → SQL IN 목록 리터럴(CHECK 제약용, 사용자 입력 아님) */
function inList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(', '))
}
