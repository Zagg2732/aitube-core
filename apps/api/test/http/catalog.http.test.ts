import type { AdminFeaturedVideoResponse } from '@aitube/contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { AdminAuthService } from '../../src/modules/admin-auth/admin-auth.service.js'
import { encodePublicFeedCursor } from '../../src/modules/catalog/domain/public-video.js'
import { FeaturedVideoRepository } from '../../src/modules/catalog/repository/featured-video.repository.js'
import { VideoStatsRepository } from '../../src/modules/catalog/repository/video-stats.repository.js'
import {
  type LatestVideoSummary,
  PipelineSummaryService,
} from '../../src/modules/pipeline/pipeline.service.js'

const findVideoStats = vi.fn<VideoStatsRepository['findVideoStats']>()
const listLatestSummaries = vi.fn<PipelineSummaryService['listLatestSummaries']>()
const findLatestSummary = vi.fn<PipelineSummaryService['findLatestSummary']>()
const findSummarizedVideoClassification =
  vi.fn<PipelineSummaryService['findSummarizedVideoClassification']>()
const findFeaturedVideo = vi.fn<FeaturedVideoRepository['findFeaturedVideo']>()
const saveFeaturedVideo = vi.fn<FeaturedVideoRepository['saveFeaturedVideo']>()
const markFeaturedVideoAsUnfeatured =
  vi.fn<FeaturedVideoRepository['markFeaturedVideoAsUnfeatured']>()

const summarizedAt = new Date('2026-12-10T00:00:00.000Z')
const fetchedAt = new Date('2026-12-11T00:00:00.000Z')
const storedStats = {
  viewCount: 438n,
  likeCount: null,
  commentCount: 12n,
  fetchedAt,
  missingSince: fetchedAt,
}
const publicStats = { viewCount: 438, likeCount: null, fetchedAt: fetchedAt.toISOString() }
const adminId = 'synthetic-admin'
const adminPassword = 'synthetic-password-0001'
const featuredVideo = {
  videoId: 'Public_v-01',
  featuredAt: summarizedAt,
  featuredBy: adminId,
  reasonText: '합성 추천 사유',
}
const featuredVideoResponse: AdminFeaturedVideoResponse = {
  featured: { ...featuredVideo, featuredAt: summarizedAt.toISOString() },
}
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
let adminToken: string

beforeAll(async () => {
  // 관리자 자격증명이 있어도 공개 경로는 토큰 없이 동작하는지 본다(관리자 경로 401 비교용)
  vi.stubEnv('ADMIN_USERNAME', adminId)
  vi.stubEnv('ADMIN_PASSWORD', adminPassword)
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PipelineSummaryService)
    .useValue({ listLatestSummaries, findLatestSummary, findSummarizedVideoClassification })
    .overrideProvider(VideoStatsRepository)
    .useValue({ findVideoStats })
    .overrideProvider(FeaturedVideoRepository)
    .useValue({ findFeaturedVideo, saveFeaturedVideo, markFeaturedVideoAsUnfeatured })
    .compile()
  adminToken = moduleRef.get(AdminAuthService).login(adminId, adminPassword).token
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
  vi.unstubAllEnvs()
})

beforeEach(() => {
  findVideoStats.mockReset().mockResolvedValue(new Map())
  listLatestSummaries.mockReset()
  findLatestSummary.mockReset()
  findFeaturedVideo.mockReset().mockResolvedValue(null)
  saveFeaturedVideo.mockReset()
  markFeaturedVideoAsUnfeatured.mockReset()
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
          stats: null,
        },
      ],
      nextCursor: null,
      featured: null,
    })
    expect(listLatestSummaries).toHaveBeenCalledWith(
      { createdAt: summarizedAt, videoId: 'Public_v-02' },
      expect.any(Number),
    )
    expect(findFeaturedVideo).not.toHaveBeenCalled()
  })

  it('목록과 목록 밖의 관리자 추천에 각 영상의 공개 통계만 싣는다', async () => {
    listLatestSummaries.mockResolvedValue([
      {
        videoId: 'Public_v-02',
        createdAt: summarizedAt,
        oneLine: latestSummary.summary.oneLine,
        video: null,
      },
    ])
    findFeaturedVideo.mockResolvedValue(featuredVideo)
    findLatestSummary.mockResolvedValue(latestSummary)
    findVideoStats.mockImplementation(async (ids) => {
      const listStats = { ...storedStats, likeCount: 0n }
      const records = new Map<string, typeof storedStats | typeof listStats>([
        [featuredVideo.videoId, storedStats],
        ['Public_v-02', listStats],
      ])
      return new Map(
        ids.flatMap((id) => {
          const record = records.get(id)
          return record === undefined ? [] : [[id, record] as const]
        }),
      )
    })

    const response = await fetch(`${baseUrl}/public/videos`)
    expect(response.status).toBe(200)
    const video = {
      videoId: 'Public_v-01',
      title: null,
      channelTitle: null,
      publishedAt: null,
      oneLine: '합성 한 줄 요약',
      summarizedAt: summarizedAt.toISOString(),
      stats: publicStats,
    }
    expect(await response.json()).toEqual({
      items: [{ ...video, videoId: 'Public_v-02', stats: { ...publicStats, likeCount: 0 } }],
      nextCursor: null,
      featured: { video, source: 'manual' },
    })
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
  it('인증 없이 200과 공개 통계를 포함한 상세 계약을 준다', async () => {
    findLatestSummary.mockResolvedValue(latestSummary)
    findVideoStats.mockResolvedValue(new Map([[latestSummary.videoId, storedStats]]))
    const response = await fetch(`${baseUrl}/public/videos/Public_v-01`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      videoId: 'Public_v-01',
      title: null,
      channelTitle: null,
      publishedAt: null,
      summarizedAt: summarizedAt.toISOString(),
      stats: publicStats,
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

  it('요약이 없는 영상에 대한 분류 결정 요청은 404이다', async () => {
    findSummarizedVideoClassification.mockResolvedValueOnce(null)
    const response = await fetch(`${baseUrl}/admin/catalog/categories/Public_v-01`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'DEV' }),
    })
    expect(response.status).toBe(404)
  })
})

describe('/admin/catalog/featured', () => {
  it.each(['GET', 'PUT', 'DELETE'])('%s는 유효한 세션이 없으면 401이다', async (method) => {
    const response = await fetch(`${baseUrl}/admin/catalog/featured`, { method })
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(findFeaturedVideo).not.toHaveBeenCalled()
    expect(saveFeaturedVideo).not.toHaveBeenCalled()
    expect(markFeaturedVideoAsUnfeatured).not.toHaveBeenCalled()
  })

  it('GET은 지정이 없으면 200과 featured가 null인 객체를 반환한다', async () => {
    const response = await requestFeaturedVideo('GET')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ featured: null })
  })

  it('GET은 공개 가능 여부와 무관하게 현재 지정 정보를 반환한다', async () => {
    findFeaturedVideo.mockResolvedValue(featuredVideo)
    const response = await requestFeaturedVideo('GET')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(featuredVideoResponse)
    expect(findLatestSummary).not.toHaveBeenCalled()
  })

  it.each([
    ['짧은 영상 ID', { videoId: 'short' }],
    ['사유 길이 상한 초과', { videoId: featuredVideo.videoId, reasonText: '가'.repeat(1001) }],
    ['클라이언트가 보낸 관리자', { videoId: featuredVideo.videoId, featuredBy: 'synthetic-other' }],
  ])('PUT은 %s 입력이면 400이다', async (_label, body) => {
    const response = await requestFeaturedVideo('PUT', body)
    expect(response.status).toBe(400)
    expect(findLatestSummary).not.toHaveBeenCalled()
    expect(saveFeaturedVideo).not.toHaveBeenCalled()
  })

  it('PUT은 공개할 수 없는 영상이면 409이고 지정하지 않는다', async () => {
    findLatestSummary.mockResolvedValue(null)
    const response = await requestFeaturedVideo('PUT', { videoId: featuredVideo.videoId })
    expect(response.status).toBe(409)
    expect(saveFeaturedVideo).not.toHaveBeenCalled()
  })

  it('PUT은 동시 지정 충돌을 409로 반환한다', async () => {
    findLatestSummary.mockResolvedValue(latestSummary)
    saveFeaturedVideo.mockResolvedValue(null)
    const response = await requestFeaturedVideo('PUT', { videoId: featuredVideo.videoId })
    expect(response.status).toBe(409)
  })

  it('PUT은 세션의 관리자와 함께 지정하고 현재 지정 정보를 반환한다', async () => {
    findLatestSummary.mockResolvedValue(latestSummary)
    saveFeaturedVideo.mockResolvedValue(featuredVideo)
    const { videoId, reasonText } = featuredVideo
    const response = await requestFeaturedVideo('PUT', { videoId, reasonText })
    expect(response.status).toBe(200)
    expect(saveFeaturedVideo).toHaveBeenCalledWith({ videoId, reasonText, featuredBy: adminId })
    expect(await response.json()).toEqual(featuredVideoResponse)
  })

  it('DELETE는 세션의 관리자로 해제하고 본문 없이 204를 반환한다', async () => {
    const response = await requestFeaturedVideo('DELETE')
    expect(response.status).toBe(204)
    expect(await response.text()).toBe('')
    expect(markFeaturedVideoAsUnfeatured).toHaveBeenCalledWith(adminId)
  })
})

function requestFeaturedVideo(method: string, body?: Record<string, string>): Promise<Response> {
  return fetch(`${baseUrl}/admin/catalog/featured`, {
    method,
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
