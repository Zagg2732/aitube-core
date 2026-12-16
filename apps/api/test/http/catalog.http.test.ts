// 실제 AppModule 배선에서 catalog가 읽는 PipelineSummaryService만 가짜로 바꿔(overrideProvider) 공개 카탈로그 영상 피드·상세
// (GET /public/videos, GET /public/videos/:videoId)의 무인증 접근·형식 오류 400·404와, 관리자 경로가 여전히 401인지 확인한다.
// 응답 필드 화이트리스트·커서 해석은 test/unit/catalog/public-video.test.ts, 대표 요약 선택·정렬은 test/db/catalog.db.test.ts.
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { encodePublicFeedCursor } from '../../src/modules/catalog/domain/public-video.js'
import {
  type LatestVideoSummary,
  PipelineSummaryService,
} from '../../src/modules/pipeline/pipeline.service.js'

const listLatestSummaries = vi.fn<PipelineSummaryService['listLatestSummaries']>()
const findLatestSummary = vi.fn<PipelineSummaryService['findLatestSummary']>()

const summarizedAt = new Date('2026-12-10T00:00:00.000Z')
const latestSummary: LatestVideoSummary = {
  videoId: 'Public_v-01',
  createdAt: summarizedAt,
  summary: {
    model: 'gemma4:12b',
    createdAtMs: summarizedAt.getTime(),
    attempts: 1,
    oneLine: '합성 한 줄 요약',
    keyPoints: ['합성 핵심'],
    details: [{ start: 1, content: '합성 상세' }],
    terms: [],
    watchPoints: [],
    aiTech: [],
    generalTech: [],
  },
  video: null,
}

let app: INestApplication
let baseUrl: string

beforeAll(async () => {
  // 관리자 자격증명이 있어도 공개 경로는 토큰 없이 동작하는지 본다(관리자 경로 401 비교용)
  vi.stubEnv('ADMIN_USERNAME', 'synthetic-admin')
  vi.stubEnv('ADMIN_PASSWORD', 'synthetic-password-0001')
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PipelineSummaryService)
    .useValue({ listLatestSummaries, findLatestSummary })
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
  vi.unstubAllEnvs()
})

beforeEach(() => {
  listLatestSummaries.mockReset()
  findLatestSummary.mockReset()
})

afterAll(async () => {
  await app.close()
})

describe('GET /public/videos', () => {
  it('인증 없이 200이고, 받은 cursor를 해석해 대표 요약 읽기 위치로 넘긴다', async () => {
    listLatestSummaries.mockResolvedValue([
      {
        videoId: 'Public_v-01',
        oneLine: '합성 한 줄 요약',
        createdAt: summarizedAt,
        video: {
          title: '합성 제목',
          channelTitle: '합성 채널',
          thumbnailUrl: 'https://example.test/thumb.jpg',
          publishedAt: null,
        },
      },
    ])
    const cursor = encodePublicFeedCursor({ summarizedAt, videoId: 'Public_v-02' })

    const response = await fetch(`${baseUrl}/public/videos?cursor=${cursor}`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      items: [
        {
          videoId: 'Public_v-01',
          title: '합성 제목',
          channelTitle: '합성 채널',
          publishedAt: null,
          oneLine: '합성 한 줄 요약',
          summarizedAt: summarizedAt.toISOString(),
        },
      ],
      nextCursor: null,
    })
    expect(listLatestSummaries).toHaveBeenCalledWith(
      { createdAt: summarizedAt, videoId: 'Public_v-02' },
      expect.any(Number),
    )
  })

  it('해석할 수 없는 cursor·영상 ID 형식이 틀린 cursor·여러 개의 cursor·알 수 없는 쿼리는 400이고 대표 요약을 읽지 않는다', async () => {
    const wrongVideoId = encodePublicFeedCursor({ summarizedAt, videoId: 'short' })
    for (const query of [
      'cursor=not-a-cursor!',
      `cursor=${wrongVideoId}`,
      'cursor=a&cursor=b',
      'page=2',
    ]) {
      const response = await fetch(`${baseUrl}/public/videos?${query}`)
      expect(response.status, query).toBe(400)
    }
    expect(listLatestSummaries).not.toHaveBeenCalled()
  })
})

describe('GET /public/videos/:videoId', () => {
  it('인증 없이 200과 상세 계약을 준다', async () => {
    findLatestSummary.mockResolvedValue(latestSummary)
    const response = await fetch(`${baseUrl}/public/videos/Public_v-01`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      videoId: 'Public_v-01',
      title: null,
      channelTitle: null,
      publishedAt: null,
      summarizedAt: summarizedAt.toISOString(),
      oneLine: '합성 한 줄 요약',
      keyPoints: ['합성 핵심'],
      details: [{ startSec: 1, content: '합성 상세' }],
      terms: [],
      watchPoints: [],
      aiTech: [],
      generalTech: [],
    })
  })

  it('videoId 형식 오류는 400이고 대표 요약을 읽지 않는다', async () => {
    const response = await fetch(`${baseUrl}/public/videos/short`)
    expect(response.status).toBe(400)
    expect(findLatestSummary).not.toHaveBeenCalled()
  })

  it('공개할 요약이 없는 영상은 404다', async () => {
    findLatestSummary.mockResolvedValue(null)
    const response = await fetch(`${baseUrl}/public/videos/Public_v-01`)
    expect(response.status).toBe(404)
  })
})

describe('관리자 경로', () => {
  it('공개 경로가 생겨도 관리자 결과 상세는 토큰 없이 401이다', async () => {
    const response = await fetch(`${baseUrl}/admin/pipeline/videos/Public_v-01/result`)
    expect(response.status).toBe(401)
  })
})
