// 일일 요약 조회(OpsDailySummaryReportService.getDailySummary) DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을
// 적용한 뒤 실행한다. 실제 AppModule에서 ops 시계(OPS_CLOCK)만 바꾼다. 회차·수집·잡·영수증·리비전은 숫자를 정해 두려고 SQL로 넣고
// (모두 정상 흐름으로 생기는 상태), 관리자 채널 판정은 DiscoveryService로 저장한다. 합성 채널·영상 ID만 쓴다.
import { randomUUID } from 'node:crypto'
import { classifyJobKey } from '@aitube/job-contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import { OPS_CLOCK } from '../../src/modules/ops/domain/daily-summary.js'
import { OpsDailySummaryReportService } from '../../src/modules/ops/ops.service.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2 })

const CHANNEL = 'UCops_summary_synthetic01'
const WORKER = 'worker-ops-summary'
const SUMMARY_MODEL = 'gemma4:12b'
const HASH = 'a'.repeat(64)
/** 낮 구간 [09:00, 21:00) KST, 밤 구간 [21:00, 다음 날 09:00) KST */
const DAY = { start: kst('2026-12-30T09:00'), end: kst('2026-12-30T21:00') }
const NIGHT = { start: kst('2026-12-30T21:00'), end: kst('2026-12-31T09:00') }
const DAY_REPORT = 'daily_summary:2026-12-30T21:00+09:00'
const NIGHT_REPORT = 'daily_summary:2026-12-31T09:00+09:00'

let nowValue = DAY.end
const clock = { now: () => nowValue }
let app: INestApplication
let service: OpsDailySummaryReportService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OPS_CLOCK)
      .useValue(clock)
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
  } finally {
    vi.unstubAllEnvs()
  }
  await app.init()
  service = app.get(OpsDailySummaryReportService)
})

beforeEach(async () => {
  await pool.query('TRUNCATE ops.event_deliveries, ops.events')
  await pool.query('TRUNCATE catalog.category_decisions')
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await pool.query('TRUNCATE discovery.periodic_collection_rounds CASCADE')
  await pool.query('TRUNCATE discovery.channel_candidates CASCADE')
  await pool.query('INSERT INTO pipeline.workers (worker_id, token_hash) VALUES ($1, $2)', [
    WORKER,
    'b'.repeat(64),
  ])
  await insertEvent(DAY_REPORT, DAY)
  await insertEvent(NIGHT_REPORT, NIGHT)
  await pool.query(
    `INSERT INTO discovery.channel_candidates (channel_id, title, description, hidden_subscriber_count, decision, reasons, signals, rule_version, evaluated_at)
     VALUES ($1, '합성 채널', '', FALSE, 'pass', '[]', '{}', 'synthetic', NOW())`,
    [CHANNEL],
  )
  await app
    .get(DiscoveryService)
    .saveChannelReview(
      CHANNEL,
      randomUUID(),
      { status: 'approved', reasonCode: 'TOPIC_FIT' },
      'synthetic-admin',
    )
})

afterAll(async () => {
  await app?.close()
  await pool.end()
})

describe('일일 요약 조회(GET /ops/summaries/:reportId의 집계)', () => {
  it('회차 6가지 판정과 회차별 새 영상 수(합·0·기록 전 null), 구간 경계(시작 포함·끝 제외)', async () => {
    const r09 = await insertRound(kst('2026-12-30T09:00'), 'finished', 'completed')
    const r12 = await insertRound(kst('2026-12-30T12:00'), 'finished', 'quota_exceeded')
    await insertRound(kst('2026-12-30T15:00'), 'missed', null)
    await insertRound(kst('2026-12-30T18:00'), 'claimed', null)
    // 낮 구간 끝(21:00) 회차는 밤 구간에 들어간다. 밤 00:00은 행이 없다(missing)
    await insertRound(kst('2026-12-30T21:00'), 'finished', 'completed')
    await insertCollection({ roundId: r09, newVideoCount: 2, finishedAt: kst('2026-12-30T09:10') })
    await insertCollection({ roundId: r09, newVideoCount: 1, finishedAt: kst('2026-12-30T09:20') })
    await insertCollection({ roundId: r12, newVideoCount: 3, finishedAt: kst('2026-12-30T12:10') })
    await insertCollection({
      roundId: r12,
      newVideoCount: null,
      finishedAt: kst('2026-12-30T12:20'),
    })

    nowValue = kst('2026-12-30T21:05')
    expect((await service.getDailySummary(DAY_REPORT)).rounds).toEqual([
      { slotAt: iso('2026-12-30T09:00'), result: 'completed', newVideos: 3 },
      { slotAt: iso('2026-12-30T12:00'), result: 'quota_exceeded', newVideos: null },
      { slotAt: iso('2026-12-30T15:00'), result: 'missed', newVideos: 0 },
      { slotAt: iso('2026-12-30T18:00'), result: 'in_progress', newVideos: 0 },
    ])
    // 맡은 지 6시간(18:00 + 6h)이 되면 중단
    nowValue = kst('2026-12-31T00:00')
    expect((await service.getDailySummary(DAY_REPORT)).rounds[3]).toMatchObject({
      result: 'stalled',
    })
    // 밤 구간: 21:00 회차, 00:00은 행 없음. asOf보다 늦은 예정 시각은 넣지 않는다
    nowValue = kst('2026-12-31T09:05')
    expect((await service.getDailySummary(NIGHT_REPORT)).rounds).toEqual([
      { slotAt: iso('2026-12-30T21:00'), result: 'completed', newVideos: 0 },
      { slotAt: iso('2026-12-31T00:00'), result: 'missing', newVideos: 0 },
    ])
    nowValue = kst('2026-12-30T23:59')
    expect((await service.getDailySummary(NIGHT_REPORT)).rounds).toHaveLength(1)
  })

  it('구간 새 영상 수는 finished_at이 구간 안인 완료 수집 전체의 합이고, 기록 전이 섞이면 null(0과 구분)', async () => {
    // 낮: 시작 시각(포함) 승인 예약 5 + 수동 1, 실패 수집은 세지 않는다. 끝 시각(21:00) 수동 4는 밤에 들어간다
    await insertCollection({ reason: 'approval_schedule', newVideoCount: 5, finishedAt: DAY.start })
    await insertCollection({ newVideoCount: 1, finishedAt: kst('2026-12-30T10:00') })
    await insertFailedCollection(kst('2026-12-30T11:00'))
    await insertCollection({ newVideoCount: 4, finishedAt: DAY.end })
    nowValue = kst('2026-12-31T09:05')
    expect((await service.getDailySummary(DAY_REPORT)).newVideos).toBe(6)
    expect((await service.getDailySummary(NIGHT_REPORT)).newVideos).toBe(4)

    await insertCollection({ newVideoCount: null, finishedAt: kst('2026-12-30T15:00') })
    expect((await service.getDailySummary(DAY_REPORT)).newVideos).toBeNull()
    await pool.query('TRUNCATE discovery.channel_collections CASCADE')
    expect((await service.getDailySummary(DAY_REPORT)).newVideos).toBe(0)
  })

  it('처리 완료는 completed_at이 구간 안인 영수증을 종류별로, 실패는 failed_at이 구간 안이고 지금도 FAILED인 잡만, 대기·실행은 지금 값', async () => {
    await insertPublicVideo('Ops_vid-001', {
      transcribeAt: kst('2026-12-30T09:00'),
      summarizeAt: kst('2026-12-30T20:59'),
      classifyAt: DAY.end,
    })
    await insertPublicVideo('Ops_vid-002', {
      transcribeAt: kst('2026-12-30T08:59'),
      summarizeAt: kst('2026-12-30T10:00'),
      classifyAt: kst('2026-12-30T11:00'),
    })
    await insertJob('Ops_vid-003', 'QUEUED')
    await insertJob('Ops_vid-004', 'QUEUED')
    await insertJob('Ops_vid-005', 'RUNNING')
    await insertJob('Ops_vid-006', 'FAILED', DAY.start)
    await insertJob('Ops_vid-007', 'FAILED', kst('2026-12-30T20:59'))
    await insertJob('Ops_vid-008', 'FAILED', DAY.end)

    nowValue = kst('2026-12-30T21:05')
    const summary = await service.getDailySummary(DAY_REPORT)
    expect(summary.processing).toEqual({
      completed: { transcribe: 1, summarize: 2, classify: 1 },
      queued: 2,
      running: 1,
      failed: 2,
    })
    expect(summary.publicVideos).toBe(2)
    expect(summary).toMatchObject({
      reportId: DAY_REPORT,
      schemaVersion: 1,
      periodStart: DAY.start.toISOString(),
      periodEnd: DAY.end.toISOString(),
      asOf: nowValue.toISOString(),
      provisional: true,
      provisionalUntil: iso('2026-12-31T03:00'),
    })
  })
})

/** KST 벽시계 → 시각 */
function kst(wall: string): Date {
  return new Date(`${wall}:00+09:00`)
}

function iso(wall: string): string {
  return kst(wall).toISOString()
}

async function insertEvent(reportId: string, period: { start: Date; end: Date }): Promise<void> {
  await pool.query(
    `INSERT INTO ops.events (kind, schema_version, report_id, period_start, period_end, created_at, payload)
     VALUES ('daily_summary.ready', 1, $1, $2, $3, $3, $4)`,
    [
      reportId,
      period.start,
      period.end,
      { reportId, periodStart: period.start, periodEnd: period.end },
    ],
  )
}

async function insertRound(
  slotAt: Date,
  state: 'claimed' | 'finished' | 'missed',
  stopReason: 'completed' | 'quota_exceeded' | null,
): Promise<number> {
  const claimedAt = state === 'missed' ? null : slotAt
  const count = state === 'finished' ? 0 : null
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO discovery.periodic_collection_rounds
       (slot_at, state, claimed_at, planned_channel_count, finished_at, stop_reason, collected_channel_count,
        failed_channel_count, skipped_channel_count, created_job_count, requeued_job_count, quota_units)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7, $7, $7, $7) RETURNING id`,
    [
      slotAt,
      state,
      claimedAt,
      claimedAt === null ? null : 1,
      state === 'finished' ? slotAt : null,
      stopReason,
      count,
    ],
  )
  return Number(rows[0].id)
}

async function insertCollection({
  reason = 'manual',
  roundId = null,
  newVideoCount,
  finishedAt,
}: {
  reason?: 'manual' | 'approval_schedule'
  roundId?: number | null
  newVideoCount: number | null
  finishedAt: Date
}): Promise<void> {
  await pool.query(
    `INSERT INTO discovery.channel_collections
       (channel_id, reason, approval_label_id, state, started_at, finished_at, video_count, quota_units, new_video_count, round_id)
     SELECT $1, $2, MAX(id), 'collected', $3, $3, 3, 2, $4, $5 FROM discovery.human_labels`,
    [CHANNEL, roundId === null ? reason : 'scheduled', finishedAt, newVideoCount, roundId],
  )
}

async function insertFailedCollection(finishedAt: Date): Promise<void> {
  await pool.query(
    `INSERT INTO discovery.channel_collections (channel_id, reason, approval_label_id, state, started_at, finished_at, failure_code)
     SELECT $1, 'manual', MAX(id), 'failed', $2, $2, 'youtube_api_error' FROM discovery.human_labels`,
    [CHANNEL, finishedAt],
  )
}

/** 전사 잡만(상태·실패 시각을 정해 둔다. RUNNING은 lease 값을 채운다) */
async function insertJob(
  videoId: string,
  state: 'QUEUED' | 'RUNNING' | 'FAILED',
  failedAt: Date | null = null,
): Promise<void> {
  const isRunning = state === 'RUNNING'
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, failure_kind, failed_at,
       lease_token_hash, lease_owner, lease_expires_at, deadline_at, claimed_at, updated_at)
     VALUES ($1, 'transcribe', $2, $3, $4, 1, 0, $5, $6, $7, $8, $9, $9, $9, NOW())`,
    [
      `transcribe-${videoId}-large-v3`,
      videoId,
      { videoId, whisperModel: 'large-v3' },
      state,
      state === 'FAILED' ? 'attempts-exhausted' : null,
      failedAt,
      isRunning ? HASH : null,
      isRunning ? WORKER : null,
      isRunning ? new Date() : null,
    ],
  )
}

/** 공개 영상 하나: 채널 영상 + 전사·요약·분류 잡·리비전·완료 영수증(종류별 완료 시각) */
async function insertPublicVideo(
  videoId: string,
  times: { transcribeAt: Date; summarizeAt: Date; classifyAt: Date },
): Promise<void> {
  await pool.query(
    "INSERT INTO discovery.channel_videos (video_id, channel_id, title, description, published_at) VALUES ($1, $2, '합성 영상 제목', '', NOW())",
    [videoId, CHANNEL],
  )
  const transcribeKey = `transcribe-${videoId}-large-v3`
  await insertCompletedJob(transcribeKey, 'transcribe', videoId, {
    videoId,
    whisperModel: 'large-v3',
  })
  const transcript = await pool.query<{ id: string }>(
    `INSERT INTO pipeline.transcript_revisions (job_key, generation, lease_epoch, video_id, whisper_model, language, transcript, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, 'large-v3', 'ko', $3, $4, $5, NOW()) RETURNING id`,
    [
      transcribeKey,
      videoId,
      { source: 'whisper', model: 'large-v3', language: 'ko', segments: [] },
      HASH,
      WORKER,
    ],
  )
  await insertReceipt(transcribeKey, 'revision_id', transcript.rows[0].id, times.transcribeAt)

  const summarizeKey = `summarize-${videoId}-large-v3--${encodeURIComponent(SUMMARY_MODEL)}`
  await insertCompletedJob(summarizeKey, 'summarize', videoId, {
    videoId,
    transcriptJobKey: transcribeKey,
    summaryModel: SUMMARY_MODEL,
  })
  const summary = await pool.query<{ id: string }>(
    `INSERT INTO pipeline.summary_revisions (job_key, generation, lease_epoch, video_id, summary_model, summary, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, $3, $4, $5, $6, NOW()) RETURNING id`,
    [
      summarizeKey,
      videoId,
      SUMMARY_MODEL,
      {
        model: SUMMARY_MODEL,
        createdAtMs: 0,
        attempts: 1,
        oneLine: '합성 요약',
        keyPoints: [],
        details: [],
        terms: [],
        watchPoints: [],
        aiTech: [],
        generalTech: [],
      },
      HASH,
      WORKER,
    ],
  )
  await insertReceipt(summarizeKey, 'summary_revision_id', summary.rows[0].id, times.summarizeAt)

  const params = { videoId, classificationModel: SUMMARY_MODEL }
  const classifyKey = classifyJobKey(params)
  await insertCompletedJob(classifyKey, 'classify', videoId, params)
  const classification = await pool.query<{ id: string }>(
    `INSERT INTO pipeline.classification_revisions
       (job_key, generation, lease_epoch, video_id, model, prompt_version, category, runner_up, confidence, reason, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, $3, 'synthetic-v1', 'DEV', 'NEWS', 'high', '합성 분류 이유', $4, $5, NOW()) RETURNING id`,
    [classifyKey, videoId, SUMMARY_MODEL, HASH, WORKER],
  )
  await insertReceipt(
    classifyKey,
    'classification_revision_id',
    classification.rows[0].id,
    times.classifyAt,
  )
}

async function insertCompletedJob(
  jobKey: string,
  kind: 'transcribe' | 'summarize' | 'classify',
  videoId: string,
  params: object,
): Promise<void> {
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, updated_at)
     VALUES ($1, $2, $3, $4, 'COMPLETED', 1, 1, NOW())`,
    [jobKey, kind, videoId, params],
  )
}

async function insertReceipt(
  jobKey: string,
  revisionColumn: 'revision_id' | 'summary_revision_id' | 'classification_revision_id',
  revisionId: string,
  completedAt: Date,
): Promise<void> {
  await pool.query(
    `INSERT INTO pipeline.completion_receipts (job_key, generation, lease_epoch, lease_token_hash, digest, ${revisionColumn}, completed_at)
     VALUES ($1, 1, 1, $2, $2, $3, $4)`,
    [jobKey, HASH, revisionId, completedAt],
  )
}
