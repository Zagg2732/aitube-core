// 검색 색인 대조·교체 DB 통합 테스트(실제 PG + 가짜 embedder HTTP 서버). npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤
// 실행한다. 잡·리비전 행은 세대를 정해 두려고 SQL로 넣는다(모두 정상 흐름으로 생기는 상태: 재전사 뒤 새 세대 전사, 반복 전사, 요약 재생성).
// 청킹 규칙은 test/unit/search/search-chunk.test.ts, 낱말 규칙은 search-terms.test.ts. 합성 영상 ID·워커·전사·요약만 쓴다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { INestApplicationContext } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../src/common/database/database.module.js'
import { PipelineSearchSourceService } from '../../src/modules/pipeline/pipeline.service.js'
import { EmbedderClient } from '../../src/modules/search/client/embedder.client.js'
import { SearchIndexRepository } from '../../src/modules/search/repository/search-index.repository.js'
import { EMBEDDING_DIMENSIONS } from '../../src/modules/search/schema/search.schema.js'
import {
  SearchIndexModule,
  SearchTermsBackfillModule,
} from '../../src/modules/search/search.module.js'
import {
  SearchIndexService,
  SearchTermsBackfillService,
} from '../../src/modules/search/search.service.js'

interface FakeEmbedder {
  model: string
  /** 이만큼 /embed가 성공한 뒤의 /embed는 503(null이면 실패하지 않는다) */
  failEmbedAfter: number | null
  /** 이 문자열이 든 텍스트가 있는 /embed는 늘 503(그 영상만 계속 실패) */
  poisonText: string | null
  embedCalls: number
}

interface SummaryContent {
  oneLine: string
  keyPoints: string[]
  details: { start: number; content: string }[]
}

interface IndexRow {
  transcript_revision_id: string | null
  summary_revision_id: string
  model_id: string
  chunk_count: number
}

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2 })

const MODEL_A = 'synthetic/e5@aaaa:q8'
const MODEL_B = 'synthetic/e5@bbbb:q8'
const SUMMARY_MODEL = 'gemma4:12b'
const videoId = 'Srch_vid-01'
const unsummarizedVideoId = 'Srch_vid-02'
const repetition = { startSec: 1, endSec: 6, firstSegmentIndex: 1, repeats: 5 }

const fake: FakeEmbedder = { model: MODEL_A, failEmbedAfter: null, poisonText: null, embedCalls: 0 }
let server: Server
let context: INestApplicationContext
let service: SearchIndexService

beforeAll(async () => {
  server = createServer((request, response) => {
    void respondAsEmbedder(request, response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  vi.stubEnv('EMBEDDER_URL', `http://127.0.0.1:${port}`)
  try {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, SearchIndexModule, SearchTermsBackfillModule],
    }).compile()
    context = await moduleRef.init()
  } finally {
    vi.unstubAllEnvs()
  }
})

beforeEach(async () => {
  // 대조 후보 커서는 서비스 인스턴스 상태라 시험마다 새로 만든다(jobs 재시작과 같은 처음 상태)
  service = new SearchIndexService(
    context.get(SearchIndexRepository),
    context.get(PipelineSearchSourceService),
    context.get(EmbedderClient),
  )
  Object.assign(fake, { model: MODEL_A, failEmbedAfter: null, poisonText: null, embedCalls: 0 })
  await pool.query('TRUNCATE search.video_index CASCADE')
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await pool.query(
    "INSERT INTO pipeline.workers (worker_id, token_hash) VALUES ('worker-search', $1)",
    ['d'.repeat(64)],
  )
  await insertJob(videoId, 'transcribe', 1)
  await insertTranscriptRevision(videoId, 1, null)
  await insertJob(videoId, 'summarize', 1)
  await insertSummaryRevision(videoId, 1)
  // 전사만 있고 요약이 아직 없는 영상은 공개되지 않으므로 색인하지 않는다
  await insertJob(unsummarizedVideoId, 'transcribe', 1)
  await insertTranscriptRevision(unsummarizedVideoId, 1, null)
})

afterAll(async () => {
  await context?.close()
  await new Promise((resolve) => server?.close(resolve))
  await pool.end()
})

describe('검색 색인 대조', () => {
  it('색인 교체는 청크마다 글자 검색 낱말을 함께 쓰고, 다시 색인하면 옛 청크의 낱말이 남지 않는다', async () => {
    await service.indexStaleVideos()
    const first = (await readChunkRows(videoId)) as { id: string; terms: string | null }[]
    expect(first).toHaveLength(2)
    for (const row of first) {
      expect(row).toMatchObject({ terms_video_id: videoId })
      expect(row.terms).not.toBeNull()
    }
    expect(first.find(({ terms }) => terms?.includes("'합성'"))).toBeDefined()

    await insertSummaryRevision(videoId, 2)
    expect(await service.indexStaleVideos()).toBe(1)

    const second = (await readChunkRows(videoId)) as { id: string; terms: string | null }[]
    expect(second.every(({ terms }) => terms !== null)).toBe(true)
    expect(second.some(({ id }) => first.some((old) => old.id === id))).toBe(false)
    expect(await countChunkTerms()).toBe(second.length)
  })

  it('낱말 백필은 저장된 청크 글로 낱말을 채우고, 다시 실행해도 결과가 같다(embedder 호출 없음)', async () => {
    await service.indexStaleVideos()
    const indexed = await readChunkRows(videoId)
    // 낱말 표 도입 전에 색인된 청크(chunk_terms 없음)
    await pool.query('TRUNCATE search.chunk_terms')
    const backfill = context.get(SearchTermsBackfillService)
    const callsBefore = fake.embedCalls

    expect(await backfill.backfillChunkTerms()).toBe(2)
    expect(await readChunkRows(videoId)).toEqual(indexed)
    expect(await backfill.backfillChunkTerms()).toBe(2)
    expect(await readChunkRows(videoId)).toEqual(indexed)
    expect(await countChunkTerms()).toBe(2)
    expect(fake.embedCalls).toBe(callsBefore)
  })

  it('요약이 있는 영상을 원천 리비전·모델과 함께 색인하고, 바뀐 것이 없으면 다음 주기는 건너뛴다', async () => {
    expect(await service.indexStaleVideos()).toBe(1)

    const index = await readIndex(videoId)
    expect(index).toEqual({
      transcript_revision_id: String(await revisionId('transcript', videoId, 1)),
      summary_revision_id: String(await revisionId('summary', videoId, 1)),
      model_id: MODEL_A,
      chunk_count: 2,
    })
    expect(await readChunkKinds(videoId)).toEqual([
      ['meta', null, null],
      ['transcript', 0, 19_000],
    ])
    expect(await readIndex(unsummarizedVideoId)).toBeNull()

    const callsBefore = fake.embedCalls
    expect(await service.indexStaleVideos()).toBe(0)
    // 모델 확인 1번뿐, 청크 임베딩 요청 없음
    expect(fake.embedCalls - callsBefore).toBe(1)
  })

  it('반복이 아닌 새 세대 전사는 다시 색인하고, 그 뒤의 반복 전사 세대는 원천을 바꾸지 않아 건너뛴다', async () => {
    await service.indexStaleVideos()
    await pool.query('UPDATE pipeline.jobs SET generation = 2 WHERE video_id = $1 AND kind = $2', [
      videoId,
      'transcribe',
    ])
    await insertTranscriptRevision(videoId, 2, null)

    expect(await service.indexStaleVideos()).toBe(1)
    expect((await readIndex(videoId))?.transcript_revision_id).toBe(
      String(await revisionId('transcript', videoId, 2)),
    )

    await pool.query('UPDATE pipeline.jobs SET generation = 3 WHERE video_id = $1 AND kind = $2', [
      videoId,
      'transcribe',
    ])
    await insertTranscriptRevision(videoId, 3, repetition)
    expect(await service.indexStaleVideos()).toBe(0)
  })

  it('새 요약 리비전과 embedder 모델 교체는 각각 다시 색인한다', async () => {
    await service.indexStaleVideos()
    await insertSummaryRevision(videoId, 2)

    expect(await service.indexStaleVideos()).toBe(1)
    expect((await readIndex(videoId))?.summary_revision_id).toBe(
      String(await revisionId('summary', videoId, 2)),
    )

    fake.model = MODEL_B
    expect(await service.indexStaleVideos()).toBe(1)
    expect((await readIndex(videoId))?.model_id).toBe(MODEL_B)
    const { rows } = await pool.query<{ model_id: string }>(
      'SELECT DISTINCT model_id FROM search.chunks WHERE video_id = $1',
      [videoId],
    )
    expect(rows).toEqual([{ model_id: MODEL_B }])
  })

  it('청크 임베딩 도중 embedder가 실패하면 아무것도 쓰지 않아 이전 색인이 그대로 남고, 복구되면 다음 주기에 색인한다', async () => {
    await service.indexStaleVideos()
    const before = await readChunkRows(videoId)
    // 전사 50세그먼트(청크 10개 남짓 → /embed 묶음 2번 이상)의 새 세대와 새 요약
    await pool.query('UPDATE pipeline.jobs SET generation = 2 WHERE video_id = $1 AND kind = $2', [
      videoId,
      'transcribe',
    ])
    await insertTranscriptRevision(videoId, 2, null, 50)
    await insertSummaryRevision(videoId, 2)
    // 대조의 모델 확인과 첫 묶음만 성공하고 둘째 묶음에서 503
    fake.failEmbedAfter = fake.embedCalls + 2

    // 영상별 실패는 주기를 깨지 않고 경고로 끝난다(뒤 영상을 막지 않게)
    expect(await service.indexStaleVideos()).toBe(0)

    expect(await readChunkRows(videoId)).toEqual(before)
    expect((await readIndex(videoId))?.summary_revision_id).toBe(
      String(await revisionId('summary', videoId, 1)),
    )

    fake.failEmbedAfter = null
    expect(await service.indexStaleVideos()).toBe(1)
    expect((await readIndex(videoId))?.summary_revision_id).toBe(
      String(await revisionId('summary', videoId, 2)),
    )
  })

  it('앞의 5편이 늘 실패해도 다음 주기는 그 뒤 영상으로 전진하고, 텍스트가 모두 빈 원천은 청크 0개로 기록한다', async () => {
    // video_id 순으로 실패 영상 5편(Srch_bad-*) → 정상 영상(Srch_vid-01) → 빈 원천 영상(Srch_vid-03)
    const poisonedIds = Array.from({ length: 5 }, (_, index) => `Srch_bad-0${index}`)
    for (const id of poisonedIds) {
      await insertJob(id, 'summarize', 1)
      await insertSummaryRevision(id, 1, {
        oneLine: '합성 독성 요약',
        keyPoints: [],
        details: [],
      })
    }
    // 제목(수집 기록)·전사 없음, 요약 텍스트는 공백뿐
    const emptyVideoId = 'Srch_vid-03'
    await insertJob(emptyVideoId, 'summarize', 1)
    await insertSummaryRevision(emptyVideoId, 1, { oneLine: '   ', keyPoints: [], details: [] })
    fake.poisonText = '독성'

    expect(await service.indexStaleVideos()).toBe(0)
    expect(await service.indexStaleVideos()).toBe(2)

    expect(await readIndex(videoId)).toMatchObject({ model_id: MODEL_A, chunk_count: 2 })
    expect(await readIndex(emptyVideoId)).toMatchObject({ model_id: MODEL_A, chunk_count: 0 })
    expect(await readChunkRows(emptyVideoId)).toEqual([])
    for (const id of poisonedIds) expect(await readIndex(id)).toBeNull()
  })
})

/** 가짜 embedder: 토큰 = 4 + 단어 수, 임베딩은 첫 성분만 1인 단위 벡터 */
async function respondAsEmbedder(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  let raw = ''
  for await (const part of request) raw += part
  const { texts } = JSON.parse(raw) as { texts: string[] }
  const tokens = texts.map((text) => 4 + text.split(' ').filter((word) => word !== '').length)
  response.setHeader('content-type', 'application/json')
  if (request.url === '/tokenize') {
    response.end(JSON.stringify({ items: tokens.map((count) => ({ tokens: count })) }))
    return
  }
  fake.embedCalls += 1
  const isPoisoned =
    fake.poisonText !== null && texts.some((text) => text.includes(fake.poisonText ?? ''))
  if (isPoisoned || (fake.failEmbedAfter !== null && fake.embedCalls > fake.failEmbedAfter)) {
    response.statusCode = 503
    response.end(JSON.stringify({ error: 'busy' }))
    return
  }
  const embedding = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) =>
    index === 0 ? 1 : 0,
  )
  response.end(
    JSON.stringify({
      model: fake.model,
      dimensions: EMBEDDING_DIMENSIONS,
      items: tokens.map((count) => ({ tokens: count, embedding })),
    }),
  )
}

async function insertJob(
  id: string,
  kind: 'transcribe' | 'summarize',
  generation: number,
): Promise<void> {
  const params =
    kind === 'transcribe'
      ? { videoId: id, whisperModel: 'large-v3' }
      : { videoId: id, transcriptJobKey: transcribeKey(id), summaryModel: SUMMARY_MODEL }
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, updated_at)
     VALUES ($1, $2, $3, $4, 'COMPLETED', $5, 1, NOW())`,
    [kind === 'transcribe' ? transcribeKey(id) : summarizeKey(id), kind, id, params, generation],
  )
}

/** segmentCount개 세그먼트(세그먼트마다 단어 50개, 10초 간격) */
async function insertTranscriptRevision(
  id: string,
  generation: number,
  revisionRepetition: typeof repetition | null,
  segmentCount = 2,
): Promise<void> {
  const segments = Array.from({ length: segmentCount }, (_, index) => ({
    startMs: index * 10_000,
    endMs: index * 10_000 + 9_000,
    text: Array.from({ length: 50 }, (_, word) => `g${generation}s${index}w${word}`).join(' '),
  }))
  await pool.query(
    `INSERT INTO pipeline.transcript_revisions (job_key, generation, lease_epoch, video_id, whisper_model, language, transcript, repetition, digest, worker_id, created_at)
     VALUES ($1, $2, 1, $3, 'large-v3', 'ko', $4, $5, $6, 'worker-search', NOW())`,
    [
      transcribeKey(id),
      generation,
      id,
      { source: 'whisper', model: 'large-v3', language: 'ko', segments },
      revisionRepetition,
      'e'.repeat(64),
    ],
  )
}

async function insertSummaryRevision(
  id: string,
  generation: number,
  content: SummaryContent = {
    oneLine: `합성 요약 ${generation}세대`,
    keyPoints: ['합성 핵심'],
    details: [{ start: 1, content: '합성 상세' }],
  },
): Promise<void> {
  if (generation > 1) {
    await pool.query('UPDATE pipeline.jobs SET generation = $2 WHERE job_key = $1', [
      summarizeKey(id),
      generation,
    ])
  }
  const summary = {
    model: SUMMARY_MODEL,
    createdAtMs: Date.parse('2026-12-20T00:00:00.000Z'),
    attempts: 1,
    ...content,
    terms: [],
    watchPoints: [],
    aiTech: [],
    generalTech: [],
  }
  await pool.query(
    `INSERT INTO pipeline.summary_revisions (job_key, generation, lease_epoch, video_id, summary_model, summary, digest, worker_id, created_at)
     VALUES ($1, $2, 1, $3, $4, $5, $6, 'worker-search', NOW())`,
    [summarizeKey(id), generation, id, SUMMARY_MODEL, summary, 'f'.repeat(64)],
  )
}

async function revisionId(
  kind: 'transcript' | 'summary',
  id: string,
  generation: number,
): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM pipeline.${kind}_revisions WHERE video_id = $1 AND generation = $2`,
    [id, generation],
  )
  return Number(rows[0].id)
}

async function readIndex(id: string): Promise<IndexRow | null> {
  const { rows } = await pool.query<IndexRow>(
    `SELECT transcript_revision_id, summary_revision_id, model_id, chunk_count
     FROM search.video_index WHERE video_id = $1`,
    [id],
  )
  return rows[0] ?? null
}

async function readChunkKinds(id: string): Promise<[string, number | null, number | null][]> {
  const { rows } = await pool.query<{
    kind: string
    start_ms: number | null
    end_ms: number | null
  }>(
    'SELECT kind, start_ms, end_ms FROM search.chunks WHERE video_id = $1 ORDER BY kind, chunk_index',
    [id],
  )
  return rows.map((row) => [row.kind, row.start_ms, row.end_ms])
}

/** 청크와 그 글자 검색 낱말(없으면 terms NULL) */
async function readChunkRows(id: string): Promise<unknown[]> {
  const { rows } = await pool.query(
    `SELECT chunk.id, chunk.kind, chunk.chunk_index, chunk.text, chunk.token_count, chunk.model_id,
       term.video_id AS terms_video_id, term.terms::TEXT AS terms
     FROM search.chunks chunk LEFT JOIN search.chunk_terms term ON term.chunk_id = chunk.id
     WHERE chunk.video_id = $1 ORDER BY chunk.id`,
    [id],
  )
  return rows
}

async function countChunkTerms(): Promise<number> {
  const { rows } = await pool.query<{ count: string }>('SELECT COUNT(*) FROM search.chunk_terms')
  return Number(rows[0].count)
}

function transcribeKey(id: string): string {
  return `transcribe-${id}-large-v3`
}

function summarizeKey(id: string): string {
  return `summarize-${id}-large-v3--${encodeURIComponent(SUMMARY_MODEL)}`
}
