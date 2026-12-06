// 실제 AppModule 배선에서 리포지토리만 가짜로 바꿔(overrideProvider) GET /admin/discovery/preview의 응답 모양을 확인한다.
// 실제 PG는 test/db.
import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import {
  type ChannelRow,
  type DiscoveryPreviewData,
  DiscoveryRepository,
  type VideoRow,
} from '../../src/modules/discovery/repository/discovery.repository.js'

const channelRow = (channelId: string, decision: ChannelRow['decision']): ChannelRow => ({
  channelId,
  title: `합성 채널 ${channelId}`,
  customUrl: null,
  thumbnailUrl: null,
  description: '합성 설명',
  publishedAt: new Date('2020-01-02T03:04:05.000Z'),
  country: 'KR',
  defaultLanguage: null,
  subscriberCount: decision === 'reject' ? 10 : 5000,
  hiddenSubscriberCount: false,
  videoCount: 50,
  viewCount: null,
  uploadsPlaylistId: `UU${channelId}`,
  decision,
  reasons: decision === 'reject' ? ['SUBSCRIBER_BELOW_THRESHOLD'] : ['AI_TOPIC_MATCHED'],
  signals: { categoryHints: [], matchedKeywords: [], subscriberTier: '1k_to_10k', flags: [] },
  ruleVersion: 'v1',
  evaluatedAt: new Date('2026-12-05T01:00:00.000Z'),
  firstSeenAt: new Date('2026-12-01T00:00:00.000Z'),
  lastFetchedAt: new Date('2026-12-05T00:59:00.000Z'),
  updatedAt: new Date('2026-12-05T01:00:00.000Z'),
})

const videoRow = (channelId: string, videoId: string): VideoRow => ({
  videoId,
  channelId,
  title: `합성 영상 ${videoId}`,
  description: '',
  publishedAt: new Date('2026-11-30T00:00:00.000Z'),
  thumbnailUrl: `https://example.invalid/${videoId}.jpg`,
  lastFetchedAt: new Date('2026-12-05T02:00:00.000Z'),
})

let loadPreview: () => Promise<DiscoveryPreviewData>
const fakeRepository = { loadPreview: () => loadPreview() }

let app: INestApplication
let previewUrl: URL

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DiscoveryRepository)
    .useValue(fakeRepository)
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  previewUrl = new URL('/admin/discovery/preview', await app.getUrl())
})

beforeEach(() => {
  loadPreview = async () => ({
    summary: { total: 2, pass: 1, review: 0, reject: 1 },
    channels: [
      { ...channelRow('UCpass', 'pass'), recentVideos: [videoRow('UCpass', 'v1')] },
      // REJECT인데 영상이 섞여 와도 응답에서는 빈 배열이어야 한다
      { ...channelRow('UCreject', 'reject'), recentVideos: [videoRow('UCreject', 'vr1')] },
    ],
  })
})

afterAll(async () => {
  await app?.close()
})

describe('GET /admin/discovery/preview', () => {
  it('저장된 채널을 계약 모양(ISO 시각·채널별 판정 시각·최근 수집 시각)으로 200 반환한다', async () => {
    const response = await fetch(previewUrl)
    expect(response.status).toBe(200)

    const body = (await response.json()) as DiscoveryPreviewResponse
    expect(Object.keys(body).sort()).toEqual(['channels', 'summary'])
    expect(body.summary).toEqual({ total: 2, pass: 1, review: 0, reject: 1 })
    expect(body.channels[0]).toEqual({
      channelId: 'UCpass',
      title: '합성 채널 UCpass',
      customUrl: null,
      thumbnailUrl: null,
      description: '합성 설명',
      publishedAt: '2020-01-02T03:04:05.000Z',
      country: 'KR',
      defaultLanguage: null,
      subscriberCount: 5000,
      hiddenSubscriberCount: false,
      videoCount: 50,
      viewCount: null,
      uploadsPlaylistId: 'UUUCpass',
      decision: 'pass',
      reasons: ['AI_TOPIC_MATCHED'],
      signals: { categoryHints: [], matchedKeywords: [], subscriberTier: '1k_to_10k', flags: [] },
      ruleVersion: 'v1',
      evaluatedAt: '2026-12-05T01:00:00.000Z',
      lastFetchedAt: '2026-12-05T00:59:00.000Z',
      recentVideos: [
        {
          videoId: 'v1',
          title: '합성 영상 v1',
          description: '',
          publishedAt: '2026-11-30T00:00:00.000Z',
          thumbnailUrl: 'https://example.invalid/v1.jpg',
        },
      ],
    })
  })

  it('REJECT 채널은 저장된 영상이 있어도 recentVideos가 빈 배열이다', async () => {
    const body = (await (await fetch(previewUrl)).json()) as DiscoveryPreviewResponse

    expect(body.channels.map((channel) => [channel.channelId, channel.recentVideos])).toEqual([
      ['UCpass', expect.any(Array)],
      ['UCreject', []],
    ])
  })

  it('저장된 채널이 없으면 빈 목록과 0 집계를 반환한다', async () => {
    loadPreview = async () => ({
      summary: { total: 0, pass: 0, review: 0, reject: 0 },
      channels: [],
    })

    expect(await (await fetch(previewUrl)).json()).toEqual({
      summary: { total: 0, pass: 0, review: 0, reject: 0 },
      channels: [],
    })
  })

  it('DB 조회가 실패하면 내부 오류 내용을 노출하지 않고 500을 반환한다', async () => {
    loadPreview = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:5432 password=secret')
    }

    const response = await fetch(previewUrl)
    const text = await response.text()

    expect(response.status).toBe(500)
    expect(text).not.toMatch(/ECONNREFUSED|5432|secret/)
  })
})

describe('앱 부팅(DiscoveryModule 실제 배선)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('Postgres·Mongo에 닿지 않고 YOUTUBE_API_KEY가 없어도 HTTP 서버가 뜨고, 리포지토리·서비스가 실제 클래스로 만들어진다', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://synth:synth@127.0.0.1:1/aitube')
    vi.stubEnv('MONGODB_URI', 'mongodb://synth:synth@127.0.0.1:1/aitube?authSource=admin')
    vi.stubEnv('YOUTUBE_API_KEY', '')
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    const realApp = moduleRef.createNestApplication({ logger: false })
    try {
      await realApp.listen(0, '127.0.0.1')
      const response = await fetch(new URL('/health', await realApp.getUrl()))

      expect(response.status).toBe(200)
      expect(realApp.get(DiscoveryRepository)).toBeInstanceOf(DiscoveryRepository)
      expect(realApp.get(DiscoveryService)).toBeInstanceOf(DiscoveryService)
    } finally {
      await realApp.close()
    }
  })
})
