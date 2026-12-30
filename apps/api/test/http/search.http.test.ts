// GET /search 배선: q 검증 400, 요청 속도 제한(429 + Retry-After, 클라이언트 IP 헤더별 창), 임베딩 서비스 실패·시간 초과의
// 글자 검색 대체(200 mode keyword), 정상 응답 계약, 공개 영상 0개 빈 결과, 동시 실행 한도 503 + Retry-After(한도 1·대기열 0). embedder는 가짜 HTTP 서버, 후보 조회·공개 영상 ID는 가짜다
// (순위·공개 필터는 test/db).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { SearchResponse } from '@aitube/contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { CatalogPublicVideoService } from '../../src/modules/catalog/catalog.service.js'
import { PipelineSummaryService } from '../../src/modules/pipeline/pipeline.service.js'
import { SearchRepository } from '../../src/modules/search/repository/search.repository.js'
import { EMBEDDING_DIMENSIONS } from '../../src/modules/search/schema/search.schema.js'

type EmbedderMode = 'ok' | 'unavailable' | 'hang'

const MODEL = 'synthetic/e5@aaaa:q8'
const PUBLIC_VIDEO_IDS = ['Search_v-01', 'Search_v-02']
const QUERY_EMBEDDING = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) =>
  index === 0 ? 1 : 0,
)
const findVectorCandidates = vi.fn<SearchRepository['findVectorCandidates']>()
const findKeywordCandidates = vi.fn<SearchRepository['findKeywordCandidates']>()
const findCollectedVideos = vi.fn<PipelineSummaryService['findCollectedVideos']>()
const findPublicVideoIds = vi.fn<CatalogPublicVideoService['findPublicVideoIds']>()

let embedderMode: EmbedderMode = 'ok'
let embedderRequests: unknown[] = []
let embedder: Server
let app: INestApplication
let baseUrl: string
/** 시험마다 다른 클라이언트 IP 헤더(속도 제한 창이 시험끼리 섞이지 않게) */
let clientIp: string
let clientIpSeq = 0

beforeAll(async () => {
  embedder = createServer((request, response) => {
    void respondAsEmbedder(request, response)
  })
  await new Promise<void>((resolve) => embedder.listen(0, '127.0.0.1', resolve))
  const { port } = embedder.address() as AddressInfo
  vi.stubEnv('EMBEDDER_URL', `http://127.0.0.1:${port}`)
  // 한도 1·대기열 0: 다른 시험은 요청을 하나씩 보내 영향이 없고, 한도 시험은 두 번째 요청이 바로 503이다
  vi.stubEnv('QUERY_MAX_CONCURRENCY', '1')
  vi.stubEnv('QUERY_QUEUE_LIMIT', '0')
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SearchRepository)
      .useValue({ findVectorCandidates, findKeywordCandidates })
      .overrideProvider(PipelineSummaryService)
      .useValue({ findCollectedVideos })
      .overrideProvider(CatalogPublicVideoService)
      .useValue({ findPublicVideoIds })
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
  } finally {
    vi.unstubAllEnvs()
  }
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  embedderMode = 'ok'
  embedderRequests = []
  clientIpSeq += 1
  clientIp = `198.51.100.${clientIpSeq}`
  findVectorCandidates.mockReset().mockResolvedValue([])
  findKeywordCandidates.mockReset().mockResolvedValue([])
  findCollectedVideos.mockReset().mockResolvedValue(new Map())
  findPublicVideoIds.mockReset().mockResolvedValue(PUBLIC_VIDEO_IDS)
})

afterAll(async () => {
  await app?.close()
  embedder?.closeAllConnections()
  await new Promise((resolve) => embedder?.close(resolve))
})

describe('GET /search', () => {
  it('인증 없이 200이고, 앞뒤 공백을 지운 질의를 query 임베딩해 벡터·글자 후보를 합친 영상 결과를 준다', async () => {
    const candidate = {
      videoId: 'Search_v-01',
      kind: 'transcript' as const,
      chunkIndex: 2,
      startMs: 61_000,
    }
    findVectorCandidates.mockResolvedValue([{ ...candidate, chunkId: 7, text: '벡터 구간 글' }])
    findKeywordCandidates.mockResolvedValue([
      {
        ...candidate,
        chunkId: 9,
        chunkIndex: 5,
        startMs: 125_000,
        text: '클로드 코드 사용법',
        coverage: 1,
      },
    ])
    findCollectedVideos.mockResolvedValue(
      new Map([
        [
          'Search_v-01',
          {
            title: '합성 검색 영상',
            channelTitle: '합성 채널',
            thumbnailUrl: 'https://example.test/t.jpg',
            publishedAt: null,
          },
        ],
      ]),
    )

    const response = await requestSearch('  클로드 코드 ')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      query: '클로드 코드',
      mode: 'hybrid',
      results: [
        {
          videoId: 'Search_v-01',
          title: '합성 검색 영상',
          channelTitle: '합성 채널',
          thumbnailUrl: 'https://example.test/t.jpg',
          segments: [
            { startMs: 61_000, excerpt: '벡터 구간 글' },
            { startMs: 125_000, excerpt: '클로드 코드 사용법' },
          ],
          matchedMeta: false,
        },
      ],
    } satisfies SearchResponse)
    expect(embedderRequests).toEqual([{ kind: 'query', texts: ['클로드 코드'] }])
    expect(findPublicVideoIds).toHaveBeenCalledTimes(1)
    expect(findKeywordCandidates).toHaveBeenCalledWith(
      '클로드 코드',
      expect.any(Array),
      PUBLIC_VIDEO_IDS,
    )
    expect(findVectorCandidates).toHaveBeenCalledWith(QUERY_EMBEDDING, MODEL, PUBLIC_VIDEO_IDS)
  })

  it('공개 영상이 없으면 후보를 조회하지 않고 빈 결과다', async () => {
    findPublicVideoIds.mockResolvedValue([])

    const response = await requestSearch('클로드')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ query: '클로드', mode: 'hybrid', results: [] })
    expect(findKeywordCandidates).not.toHaveBeenCalled()
    expect(findVectorCandidates).not.toHaveBeenCalled()
  })

  it.each([
    ['공백뿐', '   '],
    ['101자', '가'.repeat(101)],
  ])('q가 %s이면 400이고 검색하지 않는다', async (_label, q) => {
    const response = await requestSearch(q)
    expect(response.status).toBe(400)
    expect(findKeywordCandidates).not.toHaveBeenCalled()
  })

  it('q가 100자면 받는다', async () => {
    expect((await requestSearch('가'.repeat(100))).status).toBe(200)
  })

  it.each([
    ['503', 'unavailable'],
    ['시간 초과(1.5초)', 'hang'],
  ] as const)('embedder가 %s이면 글자 검색만으로 200 mode keyword다', async (_label, mode) => {
    embedderMode = mode
    const response = await requestSearch('클로드')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ mode: 'keyword', results: [] })
    expect(findKeywordCandidates).toHaveBeenCalledWith(
      '클로드',
      expect.any(Array),
      PUBLIC_VIDEO_IDS,
    )
    expect(findVectorCandidates).not.toHaveBeenCalled()
  })

  it('클라이언트 IP당 분당 30회까지 받고 31번째는 429 + Retry-After다. 다른 IP 헤더와 헤더 없는 요청은 따로 센다', async () => {
    for (let count = 1; count <= 30; count += 1) {
      expect((await requestSearch('클로드')).status).toBe(200)
    }
    const limited = await requestSearch('클로드')
    expect(limited.status).toBe(429)
    const retryAfter = Number(limited.headers.get('retry-after'))
    expect(retryAfter).toBeGreaterThanOrEqual(1)
    expect(retryAfter).toBeLessThanOrEqual(60)
    expect(findKeywordCandidates).toHaveBeenCalledTimes(30)

    expect((await requestSearch('클로드', '198.51.100.250')).status).toBe(200)
    expect((await requestSearch('클로드', null)).status).toBe(200)
  })

  it('동시 실행 한도를 넘기면 503 + Retry-After이고, 실행 중이던 검색이 실패해도 자리를 돌려준다', async () => {
    const { promise: publicVideoIds, reject } = Promise.withResolvers<string[]>()
    findPublicVideoIds.mockReturnValueOnce(publicVideoIds)
    const running = requestSearch('클로드')
    await vi.waitFor(() => expect(findPublicVideoIds).toHaveBeenCalledTimes(1))

    const busy = await requestSearch('클로드')
    expect(busy.status).toBe(503)
    expect(busy.headers.get('retry-after')).toBe('1')

    reject(new Error('합성 DB 오류'))
    expect((await running).status).toBe(500)
    expect((await requestSearch('클로드')).status).toBe(200)
  })
})

function requestSearch(q: string, ip: string | null = clientIp): Promise<Response> {
  return fetch(`${baseUrl}/search?q=${encodeURIComponent(q)}`, {
    headers: ip === null ? {} : { 'x-aitube-client-ip': ip },
  })
}

async function respondAsEmbedder(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  embedderRequests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  // 응답하지 않고 연결을 열어 둔다(클라이언트 시간 초과). afterAll이 연결을 닫는다
  if (embedderMode === 'hang') return
  if (embedderMode === 'unavailable') {
    response.writeHead(503).end()
    return
  }
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(
    JSON.stringify({
      model: MODEL,
      dimensions: EMBEDDING_DIMENSIONS,
      items: [{ tokens: 5, embedding: QUERY_EMBEDDING }],
    }),
  )
}
