// 관리자 영상 결과 상세 DB 통합 테스트(대표 잡 선택이 잡 목록과 같은지·세대 목록·기본 최신 세대·반복 정보·요약 없음). npm run verify:db가
// 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다. 실제 AppModule을 실제 PG에 붙여 PipelineService.getVideoResult를 부른다(HTTP 배선은 test/http).
// 잡·리비전 행은 세대·변경 시각·반복 값을 정해 두려고 SQL로 넣는다(모두 정상 흐름으로 생기는 상태다: 1세대 반복 → 재전사한 2세대 정상 →
// 요약 1세대). 합성 영상 ID·워커·전사·요약만 쓴다.
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import {
  PipelineJobListService,
  PipelineService,
} from '../../src/modules/pipeline/pipeline.service.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 4 })

const t0 = Date.parse('2026-12-10T00:00:00.000Z')
const HOUR = 3_600_000
const repetition = { startSec: 1, endSec: 6, firstSegmentIndex: 1, repeats: 5 }
const summaryModel = 'gemma4:12b'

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
  await pool.query(
    "INSERT INTO pipeline.workers (worker_id, token_hash) VALUES ('worker-result', $1)",
    ['d'.repeat(64)],
  )
  // R: large-v3 전사(1세대 반복 → 재전사 2세대 정상, 마지막 변경 t0+3h)와 그 요약 1세대.
  // 같은 영상의 예전 medium 전사(t0+1h, 리비전 있음)는 대표 잡이 아니다(목록과 같은 종류별 마지막 변경 잡)
  await insertJob('Result_v-0R', 'transcribe', 'large-v3', 2, at(3))
  await insertJob('Result_v-0R', 'transcribe', 'medium', 1, at(1))
  await insertJob('Result_v-0R', 'summarize', 'large-v3', 1, at(4))
  await insertTranscriptRevision('Result_v-0R', 'large-v3', 1, repetition)
  await insertTranscriptRevision('Result_v-0R', 'large-v3', 2, null)
  await insertTranscriptRevision('Result_v-0R', 'medium', 1, null)
  await insertSummaryRevision('Result_v-0R')
  // S: 전사 완료 1세대, 요약 잡 없음
  await insertJob('Result_v-0S', 'transcribe', 'large-v3', 1, at(2))
  await insertTranscriptRevision('Result_v-0S', 'large-v3', 1, null)
})

afterAll(async () => {
  await app?.close()
  await pool.end()
})

describe('관리자 영상 결과 상세(getVideoResult)', () => {
  it('목록 행과 같은 대표 잡을 고르고, 세대를 주지 않으면 전사·요약 모두 최신 세대와 세대 목록을 준다', async () => {
    const row = (await app.get(PipelineJobListService).listVideoJobs(['Result_v-0R'])).get(
      'Result_v-0R',
    )

    const result = await service.getVideoResult('Result_v-0R', {})
    expect(result.transcript?.jobKey).toBe(row?.transcribe.jobKey)
    expect(result.summary?.jobKey).toBe(row?.summarize?.jobKey)
    expect(result).toEqual({
      videoId: 'Result_v-0R',
      title: null,
      transcript: {
        jobKey: transcribeKey('Result_v-0R', 'large-v3'),
        generation: 2,
        generations: [1, 2],
        whisperModel: 'large-v3',
        language: 'ko',
        createdAt: at(2).toISOString(),
        segments: segmentsOf(2).map((segment) => ({
          startSec: segment.startMs / 1000,
          endSec: segment.endMs / 1000,
          text: segment.text,
        })),
        repetition: null,
      },
      summary: {
        jobKey: summarizeKey('Result_v-0R'),
        generation: 1,
        generations: [1],
        summaryModel,
        createdAt: at(4).toISOString(),
        oneLine: '합성 한 줄 요약',
        keyPoints: ['합성 핵심'],
        details: [{ startSec: 1, content: '합성 상세' }],
        terms: [],
        watchPoints: [
          {
            audience: '합성 시청자',
            reason: '합성 이유',
            scenes: [{ startSec: 3, description: '합성 장면' }],
          },
        ],
        aiTech: [],
        generalTech: [],
      },
    })
  })

  it('transcriptGeneration=1이면 반복 정보가 있는 1세대 전사를 주고 요약은 최신 세대 그대로다', async () => {
    const result = await service.getVideoResult('Result_v-0R', { transcriptGeneration: 1 })
    expect(result.transcript).toMatchObject({ generation: 1, generations: [1, 2], repetition })
    expect(result.summary?.generation).toBe(1)
  })

  it('요약 잡이 없는 영상은 summary가 null이고, 그 영상에 요약 세대를 요청하면 404다', async () => {
    const result = await service.getVideoResult('Result_v-0S', {})
    expect(result.transcript?.generations).toEqual([1])
    expect(result.summary).toBeNull()
    await expect(
      service.getVideoResult('Result_v-0S', { summaryGeneration: 1 }),
    ).rejects.toMatchObject({ status: 404 })
  })
})

function at(hours: number): Date {
  return new Date(t0 + hours * HOUR)
}

function transcribeKey(videoId: string, whisperModel: string): string {
  return `transcribe-${videoId}-${whisperModel}`
}

function summarizeKey(videoId: string): string {
  return `summarize-${videoId}-large-v3--${encodeURIComponent(summaryModel)}`
}

/** 세대마다 다른 합성 세그먼트(1세대는 같은 문장 반복) */
function segmentsOf(generation: number) {
  const text = generation === 1 ? '합성 반복 문장' : `합성 ${generation}세대 문장`
  return [
    { startMs: 0, endMs: 1000, text: '합성 첫 문장' },
    { startMs: 1000, endMs: 6000, text },
  ]
}

async function insertJob(
  videoId: string,
  kind: 'transcribe' | 'summarize',
  whisperModel: string,
  generation: number,
  updatedAt: Date,
): Promise<void> {
  const params =
    kind === 'transcribe'
      ? { videoId, whisperModel }
      : { videoId, transcriptJobKey: transcribeKey(videoId, whisperModel), summaryModel }
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, updated_at)
     VALUES ($1, $2, $3, $4, 'COMPLETED', $5, 1, $6)`,
    [
      kind === 'transcribe' ? transcribeKey(videoId, whisperModel) : summarizeKey(videoId),
      kind,
      videoId,
      params,
      generation,
      updatedAt,
    ],
  )
}

async function insertTranscriptRevision(
  videoId: string,
  whisperModel: string,
  generation: number,
  revisionRepetition: typeof repetition | null,
): Promise<void> {
  await pool.query(
    `INSERT INTO pipeline.transcript_revisions (job_key, generation, lease_epoch, video_id, whisper_model, language, transcript, repetition, digest, worker_id, created_at)
     VALUES ($1, $2, 1, $3, $4, 'ko', $5, $6, $7, 'worker-result', $8)`,
    [
      transcribeKey(videoId, whisperModel),
      generation,
      videoId,
      whisperModel,
      { source: 'whisper', model: whisperModel, language: 'ko', segments: segmentsOf(generation) },
      revisionRepetition,
      'e'.repeat(64),
      at(generation),
    ],
  )
}

async function insertSummaryRevision(videoId: string): Promise<void> {
  const summary = {
    model: summaryModel,
    createdAtMs: at(4).getTime(),
    attempts: 1,
    oneLine: '합성 한 줄 요약',
    keyPoints: ['합성 핵심'],
    details: [{ start: 1, content: '합성 상세' }],
    terms: [],
    watchPoints: [
      {
        audience: '합성 시청자',
        reason: '합성 이유',
        scenes: [{ start: 3, description: '합성 장면' }],
      },
    ],
    aiTech: [],
    generalTech: [],
  }
  await pool.query(
    `INSERT INTO pipeline.summary_revisions (job_key, generation, lease_epoch, video_id, summary_model, summary, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, $3, $4, $5, 'worker-result', $6)`,
    [summarizeKey(videoId), videoId, summaryModel, summary, 'f'.repeat(64), at(4)],
  )
}
