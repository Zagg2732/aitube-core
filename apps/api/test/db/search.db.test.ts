// 공개 하이브리드 검색 DB 통합 테스트(실제 PG: 벡터 Top-N·2-gram 낱말 표·컷오프·공개 필터·RRF 합치기). npm run verify:db가 임시 Postgres에
// 마이그레이션을 적용한 뒤 실행한다. 질의 임베딩은 가짜 EmbedderClient가 정해 둔 벡터를 준다(실패·시간 초과 매핑은 test/http).
// 색인(search.*)과 잡·리비전 행은 점수를 정해 두려고 SQL로 넣는다(모두 정상 흐름으로 생기는 상태). 관리자 채널 판정은
// DiscoveryService로 저장한다. 합성 영상 ID·채널·글만 쓴다.
import { randomUUID } from 'node:crypto'
import { type ClassificationCategory, classifyJobKey } from '@aitube/job-contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { CatalogPublicVideoService } from '../../src/modules/catalog/catalog.service.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import {
  EmbedderClient,
  EmbedderRequestError,
} from '../../src/modules/search/client/embedder.client.js'
import { buildQueryTerms } from '../../src/modules/search/domain/search-terms.js'
import { SearchRepository } from '../../src/modules/search/repository/search.repository.js'
import { toChunkTermsValue } from '../../src/modules/search/repository/search-terms.mapper.js'
import { EMBEDDING_DIMENSIONS } from '../../src/modules/search/schema/search.schema.js'
import { SearchService } from '../../src/modules/search/search.service.js'

interface ChunkInput {
  kind?: 'transcript' | 'meta'
  chunkIndex: number
  /** 질의 벡터와의 cosine 유사도 */
  similarity: number
  text?: string
  modelId?: string
}

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2 })

const MODEL = 'synthetic/e5@aaaa:q8'
const OTHER_MODEL = 'synthetic/e5@bbbb:q8'
const SUMMARY_MODEL = 'gemma4:12b'
const approvedChannel = 'UCsearch_synthetic_00001'
const heldChannel = 'UCsearch_synthetic_00002'
/** 질의와 글자로 일치하지 않는 전사 글 */
const UNRELATED_TEXT = 'synthetic unrelated words only'
/** 질의 벡터: 첫 축의 단위 벡터. 청크는 첫 축 성분이 곧 cosine 유사도다 */
const QUERY_VECTOR = unitVector(1)
/** 공개되지 않은 채움 영상의 청크 수: 낱말 문서 빈도 비율(흔한 낱말 20%·기능어 10%)이 실제 말뭉치처럼 작아지게 한다 */
const FILLER_CHUNK_COUNT = 40
/** 벡터 하한 미만(벡터 후보가 되지 않는 청크) */
const BELOW_VECTOR_MIN = 0.5

const fetchQueryEmbedding = vi.fn<EmbedderClient['fetchQueryEmbedding']>()
let app: INestApplication
let service: SearchService
let repository: SearchRepository
let publicVideos: CatalogPublicVideoService
let discoveryService: DiscoveryService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmbedderClient)
      .useValue({ fetchQueryEmbedding })
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
  } finally {
    vi.unstubAllEnvs()
  }
  await app.init()
  service = app.get(SearchService)
  repository = app.get(SearchRepository)
  publicVideos = app.get(CatalogPublicVideoService)
  discoveryService = app.get(DiscoveryService)
})

beforeEach(async () => {
  fetchQueryEmbedding.mockReset().mockResolvedValue({ model: MODEL, embedding: QUERY_VECTOR })
  await pool.query('TRUNCATE search.video_index CASCADE')
  await pool.query('TRUNCATE catalog.category_decisions')
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await pool.query('TRUNCATE discovery.channel_candidates CASCADE')
  await pool.query(
    "INSERT INTO pipeline.workers (worker_id, token_hash) VALUES ('worker-search', $1)",
    ['d'.repeat(64)],
  )
  for (const channel of [approvedChannel, heldChannel]) await insertChannel(channel)
  await review(approvedChannel, 'approved')
  await review(heldChannel, 'on_hold')
  await insertIndexedChunks(
    'Fill_vid-01',
    Array.from({ length: FILLER_CHUNK_COUNT }, (_, chunkIndex) => ({ chunkIndex, similarity: 0 })),
  )
})

afterAll(async () => {
  await app?.close()
  await pool.end()
})

describe('공개 검색(하이브리드)', () => {
  it('공개 피드에 보이는 영상만 결과에 넣는다(보류 채널·미분류·요약 없는 영상 제외)', async () => {
    const matching = { chunkIndex: 0, similarity: 0.95, text: '합성 검색어 구간' }
    await insertPublicVideo('Pub_vid-001')
    await insertPublicVideo('Held_vid-01', { channel: heldChannel })
    await insertPublicVideo('Uncl_vid-01', { category: 'UNCLASSIFIED' })
    for (const videoId of ['Pub_vid-001', 'Held_vid-01', 'Uncl_vid-01', 'NoSum_vid-1']) {
      await insertIndexedChunks(videoId, [matching])
    }

    const response = await service.getSearchResultList('합성 검색어')

    expect(response.mode).toBe('hybrid')
    expect(response.results.map(({ videoId }) => videoId)).toEqual(['Pub_vid-001'])
  })

  it('영상당 구간은 최대 2개이고 두 번째는 첫 구간과 이웃하지 않으며, 제목·요약 일치는 시각 없이 표시한다', async () => {
    const videos = ['Seg_vid-001', 'Seg_vid-002', 'Meta_vid-01']
    for (const videoId of videos) await insertPublicVideo(videoId)
    await insertIndexedChunks('Seg_vid-001', [
      { kind: 'meta', chunkIndex: 0, similarity: 0.99 },
      { chunkIndex: 3, similarity: 0.97 },
      { chunkIndex: 4, similarity: 0.96 },
      { chunkIndex: 5, similarity: 0.95 },
      { chunkIndex: 9, similarity: 0.94 },
    ])
    // 이웃한 두 청크뿐이면 구간은 하나
    await insertIndexedChunks('Seg_vid-002', [
      { chunkIndex: 0, similarity: 0.93 },
      { chunkIndex: 1, similarity: 0.92 },
    ])
    await insertIndexedChunks('Meta_vid-01', [{ kind: 'meta', chunkIndex: 0, similarity: 0.9 }])

    const { results } = await service.getSearchResultList('합성 질의')

    expect(
      results.map(({ videoId, segments, matchedMeta }) => [
        videoId,
        segments.map(({ startMs }) => startMs),
        matchedMeta,
      ]),
    ).toEqual([
      // 영상 점수는 meta(0.99)가 정하지만 구간은 전사 청크 3·5(4는 3과 이웃)
      ['Seg_vid-001', [startMsOf(3), startMsOf(5)], true],
      ['Seg_vid-002', [startMsOf(0)], false],
      ['Meta_vid-01', [], true],
    ])
  })

  it('RRF: 벡터·글자 양쪽에서 찾은 영상이 한쪽 1위 영상보다 위이고, 글자 일치 구간은 일치 위치 주변을 발췌한다', async () => {
    for (const videoId of ['Both_vid-01', 'Vec_vid-001', 'Kw_vid-0001'])
      await insertPublicVideo(videoId)
    const filler = '앞부분 '.repeat(40)
    await insertIndexedChunks('Vec_vid-001', [{ chunkIndex: 0, similarity: 0.99 }])
    await insertIndexedChunks('Both_vid-01', [
      { chunkIndex: 0, similarity: 0.96, text: `${filler}리액트 서버 컴포넌트 캐시 설명` },
    ])
    await insertIndexedChunks('Kw_vid-0001', [
      { chunkIndex: 0, similarity: 0.5, text: '리액트 서버 컴포넌트 이야기' },
    ])

    const { results } = await service.getSearchResultList('리액트 서버 컴포넌트 캐시')

    expect(results.map(({ videoId }) => videoId)).toEqual([
      'Both_vid-01',
      'Vec_vid-001',
      'Kw_vid-0001',
    ])
    const [excerpt] = results[0].segments.map((segment) => segment.excerpt)
    expect(excerpt.startsWith('…')).toBe(true)
    expect(excerpt).toContain('리액트 서버 컴포넌트 캐시')
    // 벡터로만 찾은 구간은 청크 앞부분
    expect(results[1].segments[0].excerpt).toBe(UNRELATED_TEXT)
  })

  it('embedder 장애면 글자 검색만으로 한글 질의를 찾는다(테스트 DB 로캘에서 한글 trigram이 생긴다)', async () => {
    fetchQueryEmbedding.mockRejectedValue(new EmbedderRequestError('embedder /embed 응답 503'))
    await insertPublicVideo('Kor_vid-001')
    await insertPublicVideo('Kor_vid-002')
    await insertIndexedChunks('Kor_vid-001', [
      {
        chunkIndex: 0,
        similarity: 0.99,
        text: '오늘은 맛있는 김치찌개를 끓이는 법을 알려 드립니다',
      },
    ])
    await insertIndexedChunks('Kor_vid-002', [{ chunkIndex: 0, similarity: 0.99 }])

    const response = await service.getSearchResultList('김치찌개')

    expect(response.mode).toBe('keyword')
    expect(response.results.map(({ videoId }) => videoId)).toEqual(['Kor_vid-001'])
    expect(response.results[0].segments[0].excerpt).toContain('김치찌개')
  })

  it('벡터 후보는 cosine 하한(0.85) 미만이거나 질의와 다른 모델로 만든 청크를 버린다', async () => {
    for (const videoId of ['Above_vid-1', 'Below_vid-1', 'Model_vid-1']) {
      await insertPublicVideo(videoId)
    }
    await insertIndexedChunks('Above_vid-1', [{ chunkIndex: 0, similarity: 0.86 }])
    await insertIndexedChunks('Below_vid-1', [{ chunkIndex: 0, similarity: 0.84 }])
    await insertIndexedChunks('Model_vid-1', [
      { chunkIndex: 0, similarity: 0.99, modelId: OTHER_MODEL },
    ])

    const { results } = await service.getSearchResultList('합성 질의')

    expect(results.map(({ videoId }) => videoId)).toEqual(['Above_vid-1'])
  })
})

describe('글자 후보(2-gram 낱말 표)와 무관 질의 컷오프', () => {
  it('붙여 쓴 질의(클로드코드로)가 띄어 쓴 자막을 찾고, 벡터 후보가 없어도 질의 낱말을 모두 맞혀 컷오프를 통과한다', async () => {
    await insertPublicVideo('Join_vid-01')
    await insertIndexedChunks('Join_vid-01', [
      { chunkIndex: 0, similarity: BELOW_VECTOR_MIN, text: '오늘은 클로드 코드 설정을 봅니다' },
    ])

    const { mode, results } = await service.getSearchResultList('클로드코드로')

    expect(mode).toBe('hybrid')
    expect(results.map(({ videoId }) => videoId)).toEqual(['Join_vid-01'])
  })

  it('흔한 낱말(기능어)만 맞는 무관 질의는 글자 후보가 있어도 커버리지 0이라 벡터 후보가 없으면 결과가 없다', async () => {
    const videoIds = Array.from({ length: 6 }, (_, index) => `Comm_vid-0${index}`)
    for (const videoId of videoIds) {
      await insertPublicVideo(videoId)
      await insertIndexedChunks(videoId, [
        { chunkIndex: 0, similarity: BELOW_VECTOR_MIN, text: '이번 영상에서 다룰 내용' },
      ])
    }

    const candidates = await repository.findKeywordCandidates(
      '감자탕 이번',
      buildQueryTerms('감자탕 이번'),
      await publicVideos.findPublicVideoIds(),
    )
    expect(candidates).toHaveLength(videoIds.length)
    expect(candidates.every(({ coverage }) => coverage === 0)).toBe(true)
    expect((await service.getSearchResultList('감자탕 이번')).results).toEqual([])
  })
})

describe('벡터 후보(거리 Top-N 뒤 하한)', () => {
  it('공개 영상 청크 중 하한 이상을 가까운 순으로 최대 30개, 정확 계산과 같게 고른다', async () => {
    await insertPublicVideo('Vect_vid-01')
    // 하한 이상 38개(상한 30을 넘김)와 하한 미만 2개, 유사도가 모두 다르다
    const similarities = Array.from({ length: 40 }, (_, index) => 0.999 - index * 0.004)
    await insertIndexedChunks(
      'Vect_vid-01',
      similarities.map((similarity, chunkIndex) => ({ chunkIndex, similarity })),
    )
    const expected = similarities
      .map((similarity, chunkIndex) => ({ similarity, chunkIndex }))
      .filter(({ similarity }) => similarity >= 0.85)
      .slice(0, 30)
      .map(({ chunkIndex }) => chunkIndex)

    const candidates = await repository.findVectorCandidates(
      QUERY_VECTOR,
      MODEL,
      await publicVideos.findPublicVideoIds(),
    )

    expect(candidates.map(({ chunkIndex }) => chunkIndex)).toEqual(expected)
  })
})

/** 첫 축 성분이 similarity인 단위 벡터(질의 벡터와의 cosine = similarity) */
function unitVector(similarity: number): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[0] = similarity
  vector[1] = Math.sqrt(1 - similarity ** 2)
  return vector
}

function startMsOf(chunkIndex: number): number {
  return chunkIndex * 10_000
}

/** 영상 하나의 색인 기록과 청크·글자 검색 낱말(전사 청크 시각은 순번에서 정한다, 색인 교체와 같은 모양) */
async function insertIndexedChunks(videoId: string, inputs: readonly ChunkInput[]): Promise<void> {
  await pool.query(
    `INSERT INTO search.video_index (video_id, transcript_revision_id, summary_revision_id, model_id, chunk_count, indexed_at)
     VALUES ($1, NULL, 1, $2, $3, NOW())`,
    [videoId, MODEL, inputs.length],
  )
  for (const { kind = 'transcript', chunkIndex, similarity, text, modelId = MODEL } of inputs) {
    const startMs = kind === 'transcript' ? startMsOf(chunkIndex) : null
    const chunkText = text ?? UNRELATED_TEXT
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO search.chunks (video_id, kind, chunk_index, start_ms, end_ms, text, token_count, embedding, model_id)
       VALUES ($1, $2, $3, $4, $5, $6, 10, $7, $8) RETURNING id`,
      [
        videoId,
        kind,
        chunkIndex,
        startMs,
        startMs === null ? null : startMs + 10_000,
        chunkText,
        JSON.stringify(unitVector(similarity)),
        modelId,
      ],
    )
    await pool.query(
      'INSERT INTO search.chunk_terms (chunk_id, video_id, terms) VALUES ($1, $2, $3)',
      [rows[0].id, videoId, toChunkTermsValue(chunkText)],
    )
  }
}

/** 채널 영상 + 요약 잡·리비전 + 분류 리비전(공개 피드 조건의 재료) */
async function insertPublicVideo(
  videoId: string,
  {
    channel = approvedChannel,
    category = 'DEV',
  }: { channel?: string; category?: ClassificationCategory } = {},
): Promise<void> {
  await pool.query(
    "INSERT INTO discovery.channel_videos (video_id, channel_id, title, description, published_at) VALUES ($1, $2, '합성 영상 제목', '', NOW())",
    [videoId, channel],
  )
  const transcriptJobKey = `transcribe-${videoId}-large-v3`
  const jobKey = `summarize-${videoId}-large-v3--${encodeURIComponent(SUMMARY_MODEL)}`
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, updated_at)
     VALUES ($1, 'summarize', $2, $3, 'COMPLETED', 1, 1, NOW())`,
    [jobKey, videoId, { videoId, transcriptJobKey, summaryModel: SUMMARY_MODEL }],
  )
  const summary = {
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
  }
  await pool.query(
    `INSERT INTO pipeline.summary_revisions (job_key, generation, lease_epoch, video_id, summary_model, summary, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, $3, $4, $5, 'worker-search', NOW())`,
    [jobKey, videoId, SUMMARY_MODEL, summary, 'f'.repeat(64)],
  )
  const params = { videoId, classificationModel: SUMMARY_MODEL }
  const classifyKey = classifyJobKey(params)
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, updated_at)
     VALUES ($1, 'classify', $2, $3, 'COMPLETED', 1, 1, NOW())`,
    [classifyKey, videoId, params],
  )
  await pool.query(
    `INSERT INTO pipeline.classification_revisions
       (job_key, generation, lease_epoch, video_id, model, prompt_version, category, runner_up, confidence, reason, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, $3, 'synthetic-v1', $4, 'NEWS', 'high', '합성 분류 이유', $5, 'worker-search', NOW())`,
    [classifyKey, videoId, SUMMARY_MODEL, category, 'a'.repeat(64)],
  )
}

async function insertChannel(channel: string): Promise<void> {
  await pool.query(
    `INSERT INTO discovery.channel_candidates (channel_id, title, description, hidden_subscriber_count, decision, reasons, signals, rule_version, evaluated_at)
     VALUES ($1, '합성 채널', '', FALSE, 'pass', '[]', '{}', 'synthetic', NOW())`,
    [channel],
  )
}

async function review(channel: string, status: 'approved' | 'on_hold'): Promise<void> {
  await discoveryService.saveChannelReview(
    channel,
    randomUUID(),
    { status, reasonCode: status === 'approved' ? 'TOPIC_FIT' : 'NEEDS_MORE_CHECK' },
    'synthetic-admin',
  )
}
