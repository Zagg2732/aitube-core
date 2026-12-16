// 관리자 잡 목록 DB 통합 테스트(영상 1개 = 1행 묶음·종류별 최신 잡·필터·정렬·상한·discovery 제목). npm run verify:db가 임시 Postgres에
// 마이그레이션을 적용한 뒤 실행한다. 실제 AppModule을 실제 PG에 붙여 PipelineService.getJobList를 부른다(HTTP 배선은 test/http).
// 잡 행은 상태·변경 시각을 정해 두려고 SQL로 넣는다(모두 정상 흐름으로 생기는 상태다: FAILED 표본은 시도 상한을 다 쓴
// attempts-exhausted). 전사 리비전도 반복 값을 정해 두려고 SQL로 넣는다. 합성 영상 ID·채널·워커·전사만 쓴다.
import type { AdminJobFilter } from '@aitube/contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { MAX_JOB_ATTEMPTS } from '../../src/modules/pipeline/domain/lease.js'
import { PipelineService } from '../../src/modules/pipeline/pipeline.service.js'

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
let service: PipelineService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication({ logger: false })
  } finally {
    vi.unstubAllEnvs()
  }
  await app.init()
  service = app.get(PipelineService)
})

beforeEach(async () => {
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await pool.query('DELETE FROM discovery.channel_candidates WHERE channel_id = $1', [channelId])
})

afterAll(async () => {
  await pool.query('DELETE FROM discovery.channel_candidates WHERE channel_id = $1', [channelId])
  await app?.close()
  await pool.end()
})

describe('관리자 잡 목록(getJobList)', () => {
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
    const { items } = await service.getJobList('all')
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
      },
    ])
  })

  it('진행 중·실패 필터는 대표 잡(종류별 최신 전사·요약) 상태로 판정한다: 예전 모델 요약 잡만 FAILED인 영상 D는 실패에서 빠지고 진행 중에 든다', async () => {
    const cases: [AdminJobFilter, string[]][] = [
      ['active', ['List_vid-0D', 'List_vid-0B']],
      ['failed', ['List_vid-0A', 'List_vid-0C']],
    ]
    for (const [filter, videoIds] of cases) {
      const { items } = await service.getJobList(filter)
      expect(
        items.map((item) => item.videoId),
        filter,
      ).toEqual(videoIds)
    }
  })
})

describe('관리자 잡 목록 상한', () => {
  it('영상이 50개를 넘으면 마지막 변경 최신 50개만 준다', async () => {
    await pool.query(
      `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, updated_at)
       SELECT 'transcribe-' || v || '-large-v3', 'transcribe', v, JSONB_BUILD_OBJECT('videoId', v, 'whisperModel', 'large-v3'),
              $1::TIMESTAMPTZ + n * INTERVAL '1 minute'
       FROM GENERATE_SERIES(1, 51) AS n, LATERAL (SELECT 'Limit_v-' || LPAD(n::TEXT, 3, '0') AS v) AS ids`,
      [new Date(t0)],
    )
    const { items } = await service.getJobList('all')
    expect(items).toHaveLength(50)
    expect(items[0]?.videoId).toBe('Limit_v-051')
    expect(items.map((item) => item.videoId)).not.toContain('Limit_v-001')
  })
})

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

async function insertCollectedVideo(videoId: string, title: string): Promise<void> {
  await pool.query(
    `INSERT INTO discovery.channel_candidates (channel_id, title, description, hidden_subscriber_count, decision, reasons, signals, rule_version, evaluated_at)
     VALUES ($1, '합성 채널', '', FALSE, 'pass', '[]', '{}', 'synthetic', NOW())
     ON CONFLICT DO NOTHING`,
    [channelId],
  )
  await pool.query(
    "INSERT INTO discovery.channel_videos (video_id, channel_id, title, description) VALUES ($1, $2, $3, '')",
    [videoId, channelId, title],
  )
}
