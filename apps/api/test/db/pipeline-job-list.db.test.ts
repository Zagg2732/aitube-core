// 관리자 잡 목록 DB 통합 테스트(영상 1개 = 1행 묶음·종류별 최신 잡·필터·정렬 4종·쪽 나누기·discovery 제목). npm run verify:db가 임시
// Postgres에 마이그레이션을 적용한 뒤 실행한다. 실제 AppModule을 실제 PG에 붙여 catalog AdminJobListService.getJobList를 부른다(HTTP 배선·
// 쿼리 검증은 test/http/pipeline.http.test.ts). 조회수·좋아요는 공개 피드와 같은 합치기(buildPublicStatsFields, 우선순위는 catalog.db.test)라
// 여기서는 정기 갱신 표본(catalog.video_stats)만 넣는다.
// 잡 행은 상태·변경 시각을 정해 두려고 SQL로 넣는다(모두 정상 흐름으로 생기는 상태다: FAILED 표본은 시도 상한을 다 쓴
// attempts-exhausted). 전사 리비전도 반복 값을 정해 두려고 SQL로 넣는다. 합성 영상 ID·채널·워커·전사만 쓴다.
import type { AdminJobFilter, AdminJobSort } from '@aitube/contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import {
  type AdminJobListRequest,
  AdminJobListService,
} from '../../src/modules/catalog/catalog.service.js'
import { MAX_JOB_ATTEMPTS } from '../../src/modules/pipeline/domain/lease.js'

interface JobSeed {
  kind: 'transcribe' | 'summarize'
  videoId: string
  state: 'QUEUED' | 'COMPLETED' | 'FAILED'
  updatedAt: Date
  summaryModel?: string
  generation?: number
}

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 4 })

const t0 = Date.parse('2026-12-10T00:00:00.000Z')
const HOUR = 3_600_000
const channelId = 'UC_synthetic_job_list'
const repetition = { startSec: 240, endSec: 1800.5, firstSegmentIndex: 60, repeats: 512 }

let app: INestApplication
let service: AdminJobListService
const firstPage: AdminJobListRequest = { status: 'all', sort: 'processed', size: 50, page: 1 }
/** 게시 시각·통계가 없는 행의 세 필드 */
const noStats = { publishedAt: null, viewCount: null, likeCount: null }

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication({ logger: false })
  } finally {
    vi.unstubAllEnvs()
  }
  await app.init()
  service = app.get(AdminJobListService)
})

beforeEach(async () => {
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await pool.query('TRUNCATE catalog.video_stats CASCADE')
  await pool.query('DELETE FROM discovery.channel_candidates WHERE channel_id = $1', [channelId])
})

afterAll(async () => {
  await pool.query('DELETE FROM discovery.channel_candidates WHERE channel_id = $1', [channelId])
  await app?.close()
  await pool.end()
})

describe('관리자 잡 목록 행·필터(getJobList)', () => {
  beforeEach(async () => {
    // A: 재전사한 전사 완료(세대 2) + 요약 FAILED(가장 늦은 변경 t0+3h), 수집한 영상(제목 있음)
    await insertJob({
      kind: 'transcribe',
      videoId: 'List_vid-0A',
      state: 'COMPLETED',
      updatedAt: at(1),
      generation: 2,
    })
    await insertJob({
      kind: 'summarize',
      videoId: 'List_vid-0A',
      state: 'FAILED',
      updatedAt: at(3),
    })
    // B: 전사 대기, 요약 없음
    await insertJob({
      kind: 'transcribe',
      videoId: 'List_vid-0B',
      state: 'QUEUED',
      updatedAt: at(2),
    })
    // C: 전사 FAILED
    await insertJob({
      kind: 'transcribe',
      videoId: 'List_vid-0C',
      state: 'FAILED',
      updatedAt: at(0),
    })
    // D: 요약 모델을 바꿔 요약 잡이 둘(예전 모델 FAILED, 새 모델 QUEUED). 대표 요약 잡은 종류별 최신인 새 모델 잡이고,
    // 예전 모델 잡은 화면·필터 모두에서 제외한다(정책: @aitube/contracts AdminJobFilter)
    await insertJob({
      kind: 'transcribe',
      videoId: 'List_vid-0D',
      state: 'COMPLETED',
      updatedAt: at(4),
    })
    await insertJob({
      kind: 'summarize',
      videoId: 'List_vid-0D',
      state: 'FAILED',
      updatedAt: at(1),
      summaryModel: 'old-model',
    })
    await insertJob({
      kind: 'summarize',
      videoId: 'List_vid-0D',
      state: 'QUEUED',
      updatedAt: at(5),
    })
    await insertCollectedVideo('List_vid-0A', '합성 영상 제목')
    // 전사 리비전: A는 1세대 반복 → 재전사한 2세대 정상, D는 1세대 반복. B·C는 리비전 없음
    await pool.query(
      "INSERT INTO pipeline.workers (worker_id, token_hash) VALUES ('worker-list', $1)",
      ['d'.repeat(64)],
    )
    await insertTranscriptRevision('List_vid-0A', 1, repetition)
    await insertTranscriptRevision('List_vid-0A', 2, null)
    await insertTranscriptRevision('List_vid-0D', 1, repetition)
  })

  it('전체는 영상 1개 = 1행으로 종류별 최신 잡을 묶어 마지막 변경 최신순이고, 수집한 영상만 제목이 있으며, 전사 반복은 최신 세대 리비전 값(없으면 null)이다', async () => {
    const { items, ...page } = await service.getJobList(firstPage)
    expect(page).toEqual({ total: 4, page: 1, size: 50 })
    expect(items).toEqual([
      {
        videoId: 'List_vid-0D',
        title: null,
        channelTitle: null,
        thumbnailUrl: null,
        transcribe: job('transcribe', 'List_vid-0D', 'COMPLETED'),
        summarize: job('summarize', 'List_vid-0D', 'QUEUED'),
        transcriptRepetition: repetition,
        updatedAt: at(5).toISOString(),
        ...noStats,
      },
      {
        videoId: 'List_vid-0A',
        title: '합성 영상 제목',
        channelTitle: '합성 채널',
        thumbnailUrl: null,
        transcribe: { ...job('transcribe', 'List_vid-0A', 'COMPLETED'), generation: 2 },
        summarize: {
          ...job('summarize', 'List_vid-0A', 'FAILED'),
          failureKind: 'attempts-exhausted',
        },
        transcriptRepetition: null,
        updatedAt: at(3).toISOString(),
        ...noStats,
      },
      {
        videoId: 'List_vid-0B',
        title: null,
        channelTitle: null,
        thumbnailUrl: null,
        transcribe: job('transcribe', 'List_vid-0B', 'QUEUED'),
        summarize: null,
        transcriptRepetition: null,
        updatedAt: at(2).toISOString(),
        ...noStats,
      },
      {
        videoId: 'List_vid-0C',
        title: null,
        channelTitle: null,
        thumbnailUrl: null,
        transcribe: {
          ...job('transcribe', 'List_vid-0C', 'FAILED'),
          failureKind: 'attempts-exhausted',
        },
        summarize: null,
        transcriptRepetition: null,
        updatedAt: at(0).toISOString(),
        ...noStats,
      },
    ])
  })

  it('진행 중·실패 필터는 대표 잡(종류별 최신 전사·요약) 상태로 판정한다: 예전 모델 요약 잡만 FAILED인 영상 D는 실패에서 빠지고 진행 중에 든다', async () => {
    const cases: [AdminJobFilter, string[]][] = [
      ['active', ['List_vid-0D', 'List_vid-0B']],
      ['failed', ['List_vid-0A', 'List_vid-0C']],
    ]
    for (const [filter, videoIds] of cases) {
      const { items } = await service.getJobList({ ...firstPage, status: filter })
      expect(
        items.map((item) => item.videoId),
        filter,
      ).toEqual(videoIds)
    }
  })
})

describe('관리자 잡 목록 정렬', () => {
  it('정렬 4종 모두 내림차순이고 값이 없는 영상은 맨 뒤, 동점(값 없음끼리)은 videoId 오름차순이다', async () => {
    // [영상, 최종 처리(시), 게시(시, null = 모름), 조회수(null = 통계 없음), 좋아요]
    const seeds: [string, number, number | null, number | null, number | null][] = [
      ['Sort_vid-01', 1, -10, 100, 5],
      ['Sort_vid-02', 3, null, null, null],
      ['Sort_vid-03', 2, -5, 300, null],
      ['Sort_vid-04', 0, -20, 200, 9],
    ]
    for (const [videoId, processed, published, views, likes] of seeds) {
      await insertJob({ kind: 'transcribe', videoId, state: 'COMPLETED', updatedAt: at(processed) })
      if (published !== null) await insertCollectedVideo(videoId, '합성 제목', at(published))
      if (views !== null) {
        await pool.query(
          'INSERT INTO catalog.video_stats (video_id, view_count, like_count, fetched_at) VALUES ($1, $2, $3, $4)',
          [videoId, views, likes, at(0)],
        )
      }
    }
    const cases: [AdminJobSort, string[]][] = [
      ['processed', ['02', '03', '01', '04']],
      ['uploaded', ['03', '01', '04', '02']],
      ['views', ['03', '04', '01', '02']],
      ['likes', ['04', '01', '02', '03']],
    ]
    for (const [sort, order] of cases) {
      const { items } = await service.getJobList({ ...firstPage, sort })
      expect(
        items.map((item) => item.videoId),
        sort,
      ).toEqual(order.map((suffix) => `Sort_vid-${suffix}`))
    }
    // 표시 값은 정렬 키와 같은 값이다
    const { items } = await service.getJobList({ ...firstPage, sort: 'likes' })
    expect(items[0]).toMatchObject({
      publishedAt: at(-20).toISOString(),
      viewCount: 200,
      likeCount: 9,
    })
    expect(items[2]).toMatchObject(noStats)
  })
})

describe('관리자 잡 목록 쪽 나누기', () => {
  beforeEach(async () => {
    // Page_vi-001~023, 번호가 클수록 최근 변경. 3의 배수 번호는 COMPLETED(진행 중 필터에서 빠짐), 나머지는 QUEUED
    await pool.query(
      `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, updated_at)
       SELECT 'transcribe-' || v || '-large-v3', 'transcribe', v, JSONB_BUILD_OBJECT('videoId', v, 'whisperModel', 'large-v3'),
              CASE WHEN n % 3 = 0 THEN 'COMPLETED' ELSE 'QUEUED' END, $1::TIMESTAMPTZ + n * INTERVAL '1 minute'
       FROM GENERATE_SERIES(1, 23) AS n, LATERAL (SELECT 'Page_vi-' || LPAD(n::TEXT, 3, '0') AS v) AS ids`,
      [new Date(t0)],
    )
  })

  it('page·size는 (page - 1) × size부터 size편이고, total은 필터에 맞는 전체 수이며, 끝을 넘는 page는 빈 목록과 total이다', async () => {
    const third = await service.getJobList({ ...firstPage, size: 10, page: 3 })
    expect(third).toMatchObject({ total: 23, page: 3, size: 10 })
    expect(third.items.map((item) => item.videoId)).toEqual(pageIds(3, 2, 1))

    const beyond = await service.getJobList({ ...firstPage, size: 10, page: 4 })
    expect(beyond).toEqual({ items: [], total: 23, page: 4, size: 10 })
  })

  it('필터와 함께 쓰면 필터에 맞는 영상만 세고 나눈다(진행 중 16편의 2쪽)', async () => {
    const second = await service.getJobList({ ...firstPage, status: 'active', size: 10, page: 2 })
    expect(second.total).toBe(16)
    expect(second.items.map((item) => item.videoId)).toEqual(pageIds(8, 7, 5, 4, 2, 1))
  })
})

function pageIds(...numbers: number[]): string[] {
  return numbers.map((n) => `Page_vi-${String(n).padStart(3, '0')}`)
}

function at(hours: number): Date {
  return new Date(t0 + hours * HOUR)
}

function jobKeyOf(kind: JobSeed['kind'], videoId: string, summaryModel = 'gemma4:12b'): string {
  return kind === 'transcribe'
    ? `transcribe-${videoId}-large-v3`
    : `summarize-${videoId}-large-v3--${encodeURIComponent(summaryModel)}`
}

function job(kind: JobSeed['kind'], videoId: string, state: JobSeed['state']) {
  return {
    jobKey: jobKeyOf(kind, videoId),
    state,
    generation: 1,
    attempt: state === 'FAILED' ? MAX_JOB_ATTEMPTS : 0,
    failureKind: null,
    failureStage: null,
  }
}

async function insertJob(seed: JobSeed): Promise<void> {
  const summaryModel = seed.summaryModel ?? 'gemma4:12b'
  const params =
    seed.kind === 'transcribe'
      ? { videoId: seed.videoId, whisperModel: 'large-v3' }
      : {
          videoId: seed.videoId,
          transcriptJobKey: jobKeyOf('transcribe', seed.videoId),
          summaryModel,
        }
  const isFailed = seed.state === 'FAILED'
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, failure_kind, failed_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      jobKeyOf(seed.kind, seed.videoId, summaryModel),
      seed.kind,
      seed.videoId,
      params,
      seed.state,
      seed.generation ?? 1,
      isFailed ? MAX_JOB_ATTEMPTS : 0,
      isFailed ? 'attempts-exhausted' : null,
      isFailed ? seed.updatedAt : null,
      seed.updatedAt,
    ],
  )
}

async function insertTranscriptRevision(
  videoId: string,
  generation: number,
  revisionRepetition: typeof repetition | null,
): Promise<void> {
  await pool.query(
    `INSERT INTO pipeline.transcript_revisions (job_key, generation, lease_epoch, video_id, whisper_model, language, transcript, repetition, digest, worker_id, created_at)
     VALUES ($1, $2, 1, $3, 'large-v3', 'ko', $4, $5, $6, 'worker-list', $7)`,
    [
      jobKeyOf('transcribe', videoId),
      generation,
      videoId,
      { source: 'whisper', model: 'large-v3', language: 'ko', segments: [] },
      revisionRepetition,
      'e'.repeat(64),
      new Date(t0),
    ],
  )
}

async function insertCollectedVideo(
  videoId: string,
  title: string,
  publishedAt: Date | null = null,
): Promise<void> {
  await pool.query(
    `INSERT INTO discovery.channel_candidates (channel_id, title, description, hidden_subscriber_count, decision, reasons, signals, rule_version, evaluated_at)
     VALUES ($1, '합성 채널', '', FALSE, 'pass', '[]', '{}', 'synthetic', NOW())
     ON CONFLICT DO NOTHING`,
    [channelId],
  )
  await pool.query(
    "INSERT INTO discovery.channel_videos (video_id, channel_id, title, description, published_at) VALUES ($1, $2, $3, '', $4)",
    [videoId, channelId, title, publishedAt],
  )
}
