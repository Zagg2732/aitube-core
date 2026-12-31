// 채널 수집 기능 DB 통합 테스트: 승인 예약(호출자)과 채널 수집(승인 확인·채널당 하나·잡 생성·결과 기록), 승인 취소 시 대기 잡 취소, 진행 집계.
// npm run verify:db가 임시 Postgres·Mongo에 마이그레이션을 적용한 뒤 실행한다. 실제 AppModule + 예약 실행기 모듈(ROLE=jobs)을
// 실제 PG·Mongo에 붙이고 판정 시계(LEASE_CLOCK)·YouTube 클라이언트 팩토리·재시도 대기만 가짜로 바꾼다(YouTube 실호출 없음).
// 영상 선별·재시도 규칙 분기는 test/unit/discovery/channel-collection.test.ts, 페이지 흐름은 discovery-collection.service.test.ts.
// 합성 채널·영상 ID만 쓴다. 매 테스트 전에 discovery·pipeline 테이블을 비운다(vitest.db.config.ts에서 파일 순차 실행).
import { randomUUID } from 'node:crypto'
import { Test, type TestingModule } from '@nestjs/testing'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { YouTubeQuotaExceededError } from '../../src/common/youtube/youtube-list.client.js'
import { YOUTUBE_CLIENT_FACTORY } from '../../src/modules/discovery/client/youtube-discovery.client.js'
import {
  COLLECTION_SLEEP,
  DiscoveryService,
  DiscoveryVideoService,
} from '../../src/modules/discovery/discovery.service.js'
import { DiscoveryRepository } from '../../src/modules/discovery/repository/discovery.repository.js'
import { channelCandidates } from '../../src/modules/discovery/schema/discovery.schema.js'
import { LEASE_CLOCK } from '../../src/modules/pipeline/domain/lease.js'
import { findLatestPeriodicSlot } from '../../src/modules/pipeline/domain/periodic-collection.js'
import { PipelineCollectionSchedulerModule } from '../../src/modules/pipeline/pipeline.module.js'
import {
  PipelineChannelCollectionService,
  PipelineCollectionSchedulerService,
  PipelineFailureService,
  PipelineLeaseService,
  PipelinePeriodicCollectionService,
  PipelineService,
  PipelineWorkerService,
} from '../../src/modules/pipeline/pipeline.service.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const testMongoUri = process.env.AITUBE_TEST_MONGODB_URI
if (!testMongoUri) {
  throw new Error('AITUBE_TEST_MONGODB_URI가 없습니다. DB 테스트는 npm run verify:db로 실행하세요.')
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 4 })
const db = drizzle(pool)

const CHANNEL = `UC${'c'.repeat(22)}`
const PLAYLIST = 'UUsynthetic-collect'
const WORKER = 'worker-collect'
/** 승인 → 예약 실행까지의 지연(COLLECTION_DELAY_MS) */
const DELAY = 5 * 60_000
/** 수집 중이 이만큼 지나면 interrupted(COLLECTION_STALE_RUNNING_MS) */
const STALE = 10 * 60_000
/** 수집 기간 안 게시 시각 */
const RECENT = new Date(Date.now() - 7 * 24 * 60 * 60_000)
/** 수집 영상 3편(11자 영상 ID) */
const VIDEOS = ['Coll_vid-01', 'Coll_vid-02', 'Coll_vid-03']

let nowMs = Date.now()
const clock = { now: () => new Date(nowMs) }
const sleep = vi.fn(async (_ms: number) => {})
/** 가짜 videos.list 응답 시각은 수집 시각(clock)보다 이만큼 이르다(통계 시각이 응답 시각인지 가린다) */
const VIDEOS_LIST_LEAD_MS = 1_000
/** 영상별 합성 통계: 두 번째 영상은 좋아요를 숨겼고 세 번째 영상은 통계가 없다 */
const STATISTICS: Record<
  string,
  { viewCount: string; likeCount?: string; commentCount?: string } | undefined
> = {
  [VIDEOS[0]]: { viewCount: '1200', likeCount: '34', commentCount: '5' },
  [VIDEOS[1]]: { viewCount: '560' },
}
/** 가짜 YouTube: 업로드 1페이지(VIDEOS, 최신순)와 10분짜리 상세(통계 포함). failWith가 있으면 그 오류로 실패한다 */
const youtube = {
  failWith: null as Error | null,
  delayMs: 0,
  listUploadsPage: vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, youtube.delayMs))
    if (youtube.failWith) throw youtube.failWith
    return {
      data: {
        items: VIDEOS.map((videoId, index) => ({
          snippet: { title: `합성 수집 ${videoId}` },
          contentDetails: {
            videoId,
            videoPublishedAt: new Date(RECENT.getTime() - index * 60_000).toISOString(),
          },
        })),
      },
      fetchedAt: clock.now(),
    }
  }),
  getVideos: vi.fn(async (ids: string[]) => ({
    data: {
      items: ids.map((id) => ({
        id,
        contentDetails: { duration: 'PT10M' },
        statistics: STATISTICS[id],
      })),
    },
    fetchedAt: new Date(clock.now().getTime() - VIDEOS_LIST_LEAD_MS),
  })),
}

let moduleRef: TestingModule
let scheduler: PipelineCollectionSchedulerService
let collector: PipelineChannelCollectionService
let periodic: PipelinePeriodicCollectionService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  vi.stubEnv('MONGODB_URI', testMongoUri)
  vi.stubEnv('YOUTUBE_API_KEY', 'synthetic-collect-key-0001')
  try {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule, PipelineCollectionSchedulerModule],
    })
      .overrideProvider(LEASE_CLOCK)
      .useValue(clock)
      .overrideProvider(YOUTUBE_CLIENT_FACTORY)
      .useValue(() => youtube)
      .overrideProvider(COLLECTION_SLEEP)
      .useValue(sleep)
      .compile()
  } finally {
    vi.unstubAllEnvs()
  }
  scheduler = moduleRef.get(PipelineCollectionSchedulerService)
  collector = moduleRef.get(PipelineChannelCollectionService)
  periodic = moduleRef.get(PipelinePeriodicCollectionService)
})

beforeEach(async () => {
  nowMs = Date.now()
  youtube.failWith = null
  youtube.delayMs = 0
  youtube.listUploadsPage.mockClear()
  youtube.getVideos.mockClear()
  sleep.mockClear()
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await pool.query(
    'TRUNCATE discovery.channel_candidates, discovery.periodic_collection_rounds CASCADE',
  )
  await db.insert(channelCandidates).values(candidate())
})

afterAll(async () => {
  await moduleRef?.close()
  await pool.end()
})

describe('승인 예약(채널 수집의 호출자)', () => {
  it('승인 저장과 같은 트랜잭션에서 판정 시각 + 5분 예약을 만들고, 다음 판정(재승인 포함)은 실행 전 예약을 건너뜀으로 끝낸다', async () => {
    await review('on_hold')
    const first = await review('approved')
    const second = await review('approved')

    const { rows } = await pool.query(
      `SELECT s.approval_label_id, s.state, s.run_at, s.created_at, l.created_at AS label_created_at
       FROM discovery.collection_schedules s JOIN discovery.human_labels l ON l.id = s.approval_label_id
       ORDER BY s.id`,
    )
    expect(rows.map((row) => [Number(row.approval_label_id), row.state])).toEqual([
      [first, 'skipped'],
      [second, 'scheduled'],
    ])
    expect(rows[1].run_at.getTime()).toBe(rows[1].label_created_at.getTime() + DELAY)
    // 수집 예약은 잠금을 잡은 뒤 기록한 판정 시각을 공유한다
    expect(rows[1].created_at.getTime()).toBe(rows[1].label_created_at.getTime())
  })

  it('5분 전에는 부르지 않고, 5분이 되면 채널 수집을 불러 전사 잡(+ outbox)을 만들고 예약에 수집을 잇는다(심사용 최근 영상은 그대로)', async () => {
    await review('approved')
    const runAt = await runAtOf()

    nowMs = runAt - 1
    expect(await scheduler.runCollectionCycle()).toMatchObject({ collected: 0 })
    expect(youtube.listUploadsPage).not.toHaveBeenCalled()

    nowMs = runAt
    expect(await scheduler.runCollectionCycle()).toMatchObject({ collected: 1 })
    const run = await collectionRow()
    expect(run).toMatchObject({
      reason: 'approval_schedule',
      state: 'collected',
      video_count: 3,
      quota_units: 2,
      retry_count: 0,
    })
    expect(await scheduleRow()).toMatchObject({ state: 'fired', collection_id: run.id })
    expect(await jobStates()).toEqual(VIDEOS.map((videoId) => [videoId, 'QUEUED', 1]))
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM pipeline.dispatch_outbox')
    expect(rows[0].n).toBe(3)
    // 요약 잡 입력·관리자 목록이 읽는 제목은 수집 영상에서도 나온다
    expect(await moduleRef.get(DiscoveryVideoService).findVideoTitle(VIDEOS[0])).toBe(
      `합성 수집 ${VIDEOS[0]}`,
    )
    const { channels } = await moduleRef.get(DiscoveryRepository).loadPreview()
    expect(channels[0].recentVideos).toEqual([])
  })

  it('실행 전에 보류하면 예약은 건너뜀으로 끝나고 YouTube를 부르지 않는다', async () => {
    await review('approved')
    const runAt = await runAtOf()
    await review('on_hold')

    nowMs = runAt
    await scheduler.runCollectionCycle()
    expect(await scheduleRow()).toMatchObject({ state: 'skipped', collection_id: null })
    expect(youtube.listUploadsPage).not.toHaveBeenCalled()
    expect(await jobStates()).toEqual([])
  })

  it('두 실행기가 동시에 돌아도 한 예약은 한 번만 수집한다', async () => {
    await review('approved')
    nowMs = (await runAtOf()) + 1
    youtube.delayMs = 50

    const results = await Promise.all([
      scheduler.runCollectionCycle(),
      scheduler.runCollectionCycle(),
    ])

    expect(results.map((count) => count.collected).sort()).toEqual([0, 1])
    expect(youtube.listUploadsPage).toHaveBeenCalledOnce()
    expect(await jobStates()).toHaveLength(3)
  })
})

describe('채널 수집 기능(collectChannel, 수동 수집 진입점)', () => {
  it('수동 수집도 같은 기능이다: 승인 채널이면 수집·잡 생성까지 하고, 승인이 아니거나 없는 채널이면 행을 남기지 않는다', async () => {
    expect(await collector.collectChannel(CHANNEL, 'manual')).toEqual({ status: 'not_approved' })
    expect(await collector.collectChannel(`UC${'z'.repeat(22)}`, 'manual')).toEqual({
      status: 'channel_missing',
    })
    expect(await collectionRow()).toBeUndefined()

    await review('approved')
    expect(await collector.collectChannel(CHANNEL, 'manual')).toMatchObject({
      status: 'collected',
      videoCount: 3,
      jobs: { created: 3, requeued: 0, skipped: 0 },
    })
    // 새 영상 수는 전사 잡이 새로 생긴 영상만 센다
    expect(await collectionRow()).toMatchObject({
      reason: 'manual',
      state: 'collected',
      new_video_count: 3,
    })
    // 이미 전사 잡이 있으면 다시 만들지 않는다(건너뜀은 새 영상이 아니다)
    expect(await collector.collectChannel(CHANNEL, 'manual')).toMatchObject({
      jobs: { created: 0, requeued: 0, skipped: 3 },
    })
    expect(await collectionRow()).toMatchObject({ video_count: 3, new_video_count: 0 })
  })

  it('수집 시점 통계를 videos.list 응답 시각과 함께 저장하고, 숨긴 좋아요·없는 통계는 NULL로 둔다', async () => {
    await review('approved')
    await collector.collectChannel(CHANNEL, 'manual')

    const { rows } = await pool.query(
      `SELECT video_id, view_count, like_count, comment_count, stats_fetched_at, collected_at
       FROM discovery.collected_videos ORDER BY video_id`,
    )
    const responseAt = new Date(nowMs - VIDEOS_LIST_LEAD_MS)
    const collectedAt = new Date(nowMs)
    const times = { stats_fetched_at: responseAt, collected_at: collectedAt }
    expect(rows).toEqual([
      { video_id: VIDEOS[0], view_count: '1200', like_count: '34', comment_count: '5', ...times },
      { video_id: VIDEOS[1], view_count: '560', like_count: null, comment_count: null, ...times },
      { video_id: VIDEOS[2], view_count: null, like_count: null, comment_count: null, ...times },
    ])
  })

  it('같은 채널은 동시에 하나만 수집한다(나중 호출은 busy, YouTube 1번)', async () => {
    await review('approved')
    youtube.delayMs = 50

    const outcomes = await Promise.all([
      collector.collectChannel(CHANNEL, 'manual'),
      collector.collectChannel(CHANNEL, 'approval_schedule'),
    ])

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['busy', 'collected'])
    expect(youtube.listUploadsPage).toHaveBeenCalledOnce()
  })

  it('수집 중에 프로세스가 끝나 남은 running은 오래되면 interrupted로 끝나 다시 수집할 수 있다', async () => {
    await review('approved')
    await pool.query(
      `INSERT INTO discovery.channel_collections (channel_id, reason, approval_label_id, started_at)
       SELECT $1, 'manual', id, $2 FROM discovery.human_labels`,
      [CHANNEL, new Date(nowMs - STALE)],
    )
    expect(await collector.collectChannel(CHANNEL, 'manual')).toMatchObject({
      status: 'collected',
    })
    const { rows } = await pool.query(
      'SELECT state, failure_code FROM discovery.channel_collections ORDER BY id',
    )
    expect(rows).toEqual([
      { state: 'failed', failure_code: 'interrupted' },
      { state: 'collected', failure_code: null },
    ])
  })

  it('전사 잡이 이미 있는 영상(다른 모델 포함)은 건너뛰고 나머지만 만든다', async () => {
    await moduleRef.get(PipelineService).submitJob({ videoId: VIDEOS[1], whisperModel: 'small' })
    await review('approved')

    await collector.collectChannel(CHANNEL, 'manual')
    const keys = (await pool.query('SELECT job_key FROM pipeline.jobs ORDER BY job_key')).rows
    expect(keys.map((row) => row.job_key)).toEqual([
      `transcribe-${VIDEOS[0]}-large-v3`,
      `transcribe-${VIDEOS[1]}-small`,
      `transcribe-${VIDEOS[2]}-large-v3`,
    ])
  })

  it('YouTube 일시 오류는 3번 다시 부른 뒤 실패(코드·재시도 횟수만)로 끝내고 잡을 만들지 않는다', async () => {
    youtube.failWith = new Error('YouTube playlistItems.list 요청 실패: 500 합성 원문')
    await review('approved')

    expect(await collector.collectChannel(CHANNEL, 'manual')).toMatchObject({
      status: 'failed',
      code: 'youtube_api_error',
    })
    expect(sleep.mock.calls).toEqual([[2_000], [4_000], [8_000]])
    expect(youtube.listUploadsPage).toHaveBeenCalledTimes(4)
    expect(await collectionRow()).toMatchObject({
      state: 'failed',
      retry_count: 3,
      failure_code: 'youtube_api_error',
      new_video_count: null,
    })
    const { rows } = await pool.query(
      'SELECT to_jsonb(c)::text AS row FROM discovery.channel_collections c',
    )
    expect(rows[0].row).not.toContain('합성 원문')
    expect(await jobStates()).toEqual([])
  })
})

describe('정기 수집 회차(PipelinePeriodicCollectionService)', () => {
  it('첫 배포(회차 행 없음)는 놓친 회차를 채우지 않고, 가장 최근 예정 시각을 동시에 불러도 한 번만 맡아 결과를 기록하고 채널 수집을 회차에 잇는다', async () => {
    await review('approved')

    const rounds = await Promise.all([
      periodic.runDuePeriodicRound(),
      periodic.runDuePeriodicRound(),
    ])
    expect(rounds.filter((round) => round !== null)).toEqual([
      expect.objectContaining({ collected: 1, createdJobs: 3 }),
    ])
    expect(await periodic.runDuePeriodicRound()).toBeNull()

    const [round, ...others] = await roundRows()
    expect(others).toEqual([])
    expect(round).toMatchObject({
      slot_at: findLatestPeriodicSlot(clock.now()),
      state: 'finished',
      claimed_at: clock.now(),
      finished_at: clock.now(),
      planned_channel_count: 1,
      stop_reason: 'completed',
      collected_channel_count: 1,
      failed_channel_count: 0,
      skipped_channel_count: 0,
      created_job_count: 3,
      requeued_job_count: 0,
      quota_units: 2,
    })
    expect(await collectionRow()).toMatchObject({
      reason: 'scheduled',
      state: 'collected',
      round_id: round.id,
    })
    expect(youtube.listUploadsPage).toHaveBeenCalledOnce()
  })

  it('마지막 회차 행과 이번 회차 사이의 예정 시각을 missed로 채우고, 맡은 뒤 끝나지 않은 앞 회차는 claimed로 남는다', async () => {
    await review('approved')
    const slot = findLatestPeriodicSlot(clock.now())
    const dayBefore = new Date(slot.getTime() - 24 * 60 * 60_000)
    await pool.query(
      `INSERT INTO discovery.periodic_collection_rounds (slot_at, state, claimed_at, planned_channel_count)
       VALUES ($1, 'claimed', $1, 1)`,
      [dayBefore],
    )

    await periodic.runDuePeriodicRound()

    const rows = await roundRows()
    expect(rows.map((row) => row.state)).toEqual([
      'claimed',
      ...Array(5).fill('missed'),
      'finished',
    ])
    expect(rows.at(-1)?.slot_at).toEqual(slot)
    expect(rows.slice(1, -1)).toEqual(
      Array(5).fill(expect.objectContaining({ claimed_at: null, planned_channel_count: null })),
    )
  })

  it('YouTube 할당량 초과로 멈춘 회차는 종료 사유 quota_exceeded로 끝난다', async () => {
    await review('approved')
    youtube.failWith = new YouTubeQuotaExceededError('합성 할당량 초과')

    expect(await periodic.runDuePeriodicRound()).toMatchObject({ isStoppedByQuota: true })

    expect(await roundRows()).toEqual([
      expect.objectContaining({
        state: 'finished',
        stop_reason: 'quota_exceeded',
        collected_channel_count: 0,
        failed_channel_count: 1,
        quota_units: 0,
      }),
    ])
  })
})

describe('승인 취소 → 대기 잡 취소', () => {
  it('보류로 바꾸면 그 채널 수집 영상의 QUEUED 잡만 CANCELLED가 되고 RUNNING·FAILED는 그대로이며, CANCELLED는 claim되지 않는다', async () => {
    await collectApproved()
    await moduleRef.get(PipelineWorkerService).registerWorker(WORKER)
    await claim(VIDEOS[0])
    await failJob(VIDEOS[1])

    await review('on_hold')
    // 판정 저장은 표시만 하고, 취소는 예약 실행기 주기가 한다
    expect((await jobStates())[2][1]).toBe('QUEUED')
    expect(await scheduler.runCollectionCycle()).toMatchObject({ cancelledJobs: 1 })

    expect(await jobStates()).toEqual([
      [VIDEOS[0], 'RUNNING', 1],
      [VIDEOS[1], 'FAILED', 1],
      [VIDEOS[2], 'CANCELLED', 1],
    ])
    expect((await collectionRow()).revocation_handled_at).not.toBeNull()
    // 다음 주기는 다시 취소하지 않는다
    expect(await scheduler.runCollectionCycle()).toMatchObject({ cancelledJobs: 0 })
    await expect(claim(VIDEOS[2])).rejects.toMatchObject({
      status: 409,
      response: { reason: 'superseded' },
    })
    expect((await jobStates())[2][1]).toBe('CANCELLED')
  })

  it('취소를 처리하기 전에 재승인하면 대기 잡을 취소하지 않는다', async () => {
    await collectApproved()
    await review('on_hold')
    await review('approved')

    expect(await scheduler.runCollectionCycle()).toMatchObject({ cancelledJobs: 0 })
    expect(await jobStates()).toEqual(VIDEOS.map((videoId) => [videoId, 'QUEUED', 1]))
    expect((await collectionRow()).revocation_handled_at).not.toBeNull()
  })

  it('재승인으로 취소 없이 처리된 뒤 예약 실행 전에 다시 거절하면, 다음 주기가 그 대기 잡을 취소한다', async () => {
    await collectApproved()
    await review('rejected')
    await review('approved')
    expect(await scheduler.runCollectionCycle()).toMatchObject({ cancelledJobs: 0 })

    await review('rejected')
    expect(await scheduler.runCollectionCycle()).toMatchObject({ cancelledJobs: 3 })
    expect(await jobStates()).toEqual(VIDEOS.map((videoId) => [videoId, 'CANCELLED', 1]))
    expect(await scheduleRow()).toMatchObject({ state: 'skipped' })
  })

  it('재승인 수집은 취소된 잡을 새 세대로 다시 대기시키고 이미 있는 잡은 다시 만들지 않는다', async () => {
    await collectApproved()
    await review('rejected')
    await scheduler.runCollectionCycle()
    await review('approved')
    nowMs = (await runAtOf()) + 1

    await scheduler.runCollectionCycle()
    expect(await jobStates()).toEqual(VIDEOS.map((videoId) => [videoId, 'QUEUED', 2]))
  })

  it('운영자 재시도는 CANCELLED 잡도 FAILED와 같게 새 세대로 되돌린다', async () => {
    await collectApproved()
    await review('reset')
    await scheduler.runCollectionCycle()

    const retried = await moduleRef
      .get(PipelineFailureService)
      .retryJob(`transcribe-${VIDEOS[0]}-large-v3`)
    expect(retried.generation).toBe(2)
    expect((await jobStates())[0]).toEqual([VIDEOS[0], 'QUEUED', 2])
  })
})

describe('승인 채널 목록의 수집 상태·진행 집계', () => {
  it('수집 전에는 예약 상태, 수집 뒤에는 현재 승인 아래 마지막 수집과 수집 영상의 대표 잡 집계를 준다', async () => {
    await review('approved')
    const runAt = await runAtOf()
    const [before] = await approvedItems()
    expect(before.collection).toMatchObject({
      state: 'scheduled',
      reason: 'approval_schedule',
      at: new Date(runAt).toISOString(),
    })

    nowMs = runAt + 1
    await scheduler.runCollectionCycle()
    await failJob(VIDEOS[2])

    const [item] = await approvedItems()
    expect(item.collection).toMatchObject({ state: 'collected', videoCount: 3, retryCount: 0 })
    expect(item.progress).toEqual({
      collectedCount: 3,
      transcribedCount: 0,
      summarizedCount: 0,
      failedCount: 1,
      cancelledCount: 0,
    })
  })
})

/** 관리자 판정을 저장하고 그 기록 ID를 돌려준다 */
async function review(status: 'approved' | 'on_hold' | 'rejected' | 'reset'): Promise<number> {
  const reasonCode = {
    approved: 'TOPIC_FIT',
    on_hold: 'NEEDS_MORE_CHECK',
    rejected: 'TOPIC_MISMATCH',
    reset: 'NEEDS_RE_REVIEW',
  } as const
  const requestKey = randomUUID()
  await moduleRef
    .get(DiscoveryService)
    .saveChannelReview(
      CHANNEL,
      requestKey,
      { status, reasonCode: reasonCode[status] },
      'synthetic-admin',
    )
  const { rows } = await pool.query(
    'SELECT id FROM discovery.human_labels WHERE request_key = $1',
    [requestKey],
  )
  return Number(rows[0].id)
}

/** 승인하고 5분 뒤 예약 실행으로 수집까지 마친다 */
async function collectApproved(): Promise<void> {
  await review('approved')
  nowMs = (await runAtOf()) + 1
  await scheduler.runCollectionCycle()
}

async function approvedItems() {
  return (await moduleRef.get(PipelineService).getApprovedChannelList()).items
}

/** 마지막 예약의 실행 예정 시각(ms) */
async function runAtOf(): Promise<number> {
  return (await scheduleRow()).run_at.getTime()
}

async function scheduleRow() {
  const { rows } = await pool.query(
    'SELECT * FROM discovery.collection_schedules ORDER BY id DESC LIMIT 1',
  )
  return rows[0]
}

/** 정기 수집 회차 행(예정 시각 순) */
async function roundRows() {
  const { rows } = await pool.query(
    'SELECT * FROM discovery.periodic_collection_rounds ORDER BY slot_at',
  )
  return rows
}

async function collectionRow() {
  const { rows } = await pool.query(
    'SELECT * FROM discovery.channel_collections ORDER BY id DESC LIMIT 1',
  )
  return rows[0]
}

/** 전사 잡 [영상, 상태, 세대] (영상 순) */
async function jobStates(): Promise<[string, string, number][]> {
  const { rows } = await pool.query(
    "SELECT video_id, state, generation FROM pipeline.jobs WHERE kind = 'transcribe' ORDER BY video_id",
  )
  return rows.map((row) => [row.video_id, row.state, row.generation])
}

async function failJob(videoId: string): Promise<void> {
  await pool.query(
    `UPDATE pipeline.jobs SET state = 'FAILED', failure_kind = 'video-unavailable', failed_at = NOW()
     WHERE video_id = $1`,
    [videoId],
  )
}

function claim(videoId: string) {
  return moduleRef
    .get(PipelineLeaseService)
    .claimJob(WORKER, `transcribe-${videoId}-large-v3`, { generation: 1 })
}

function candidate(): typeof channelCandidates.$inferInsert {
  return {
    channelId: CHANNEL,
    title: '합성 수집 채널',
    description: '합성 설명',
    hiddenSubscriberCount: false,
    uploadsPlaylistId: PLAYLIST,
    decision: 'pass',
    reasons: ['AI_TOPIC_MATCHED'],
    signals: { categoryHints: [], matchedKeywords: [], subscriberTier: '1k_to_10k', flags: [] },
    ruleVersion: 'v1',
    evaluatedAt: new Date('2026-12-01T00:00:00.000Z'),
  }
}
