// DiscoveryService 수집·재평가 단위 테스트(프리뷰 응답 모양은 test/http/discovery.http.test.ts).
// 실제 모듈 배선(DatabaseModule·MongoModule·DiscoveryModule)을 쓰고
// 리포지토리·원본 로그 저장소·YouTube 클라이언트 팩토리만 가짜로 바꾼다(overrideProvider). DB·Mongo·YouTube에 접속하지 않는다.
import { Test, type TestingModule } from '@nestjs/testing'
import { ObjectId } from 'mongodb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../../src/common/database/database.module.js'
import { DbWriteError } from '../../../src/common/database/db-write.js'
import { MongoModule } from '../../../src/common/mongo/mongo.module.js'
import {
  RawLogSaveError,
  YOUTUBE_CLIENT_FACTORY,
  YouTubeQuotaExceededError,
} from '../../../src/modules/discovery/client/youtube-discovery.client.js'
import { DiscoveryModule } from '../../../src/modules/discovery/discovery.module.js'
import {
  DiscoveryService,
  MISSING_API_KEY_MESSAGE,
} from '../../../src/modules/discovery/discovery.service.js'
import { DiscoveryRepository } from '../../../src/modules/discovery/repository/discovery.repository.js'
import { YouTubeRawLogRepository } from '../../../src/modules/discovery/repository/youtube-raw-log.repository.js'
import { syntheticChannel } from '../../fixtures/youtube/channels.js'

const API_KEY = 'synthetic-ingest-key-0001'
const T1 = new Date('2026-12-06T00:00:00.000Z')
const T2 = new Date('2026-12-06T00:01:00.000Z')

const list = <T>(items: T[], fetchedAt = T1) => ({ data: { items }, fetchedAt })
const playlistItem = (videoId: string) => ({
  snippet: { title: `합성 영상 ${videoId}` },
  contentDetails: { videoId, videoPublishedAt: '2026-12-01T00:00:00Z' },
})

const repository = {
  checkReady: vi.fn(),
  upsertChannels: vi.fn(),
  upsertVideos: vi.fn(),
  listUploadTargets: vi.fn(),
  listForReevaluation: vi.fn(),
  updateEvaluations: vi.fn(),
}
const rawLog = { ensureIndexes: vi.fn(), save: vi.fn(), listByEntityId: vi.fn(), findById: vi.fn() }
const client = { searchChannels: vi.fn(), getChannels: vi.fn(), getRecentUploads: vi.fn() }
const createClient = vi.fn(() => client)

let moduleRef: TestingModule | undefined
let service: DiscoveryService

beforeEach(async () => {
  vi.resetAllMocks()
  createClient.mockImplementation(() => client)
  repository.checkReady.mockResolvedValue(undefined)
  rawLog.ensureIndexes.mockResolvedValue(undefined)
  vi.stubEnv('YOUTUBE_API_KEY', API_KEY)
  await compileService()
})

async function compileService() {
  await moduleRef?.close()
  moduleRef = undefined
  moduleRef = await Test.createTestingModule({
    imports: [DatabaseModule, MongoModule, DiscoveryModule],
  })
    .overrideProvider(DiscoveryRepository)
    .useValue(repository)
    .overrideProvider(YouTubeRawLogRepository)
    .useValue(rawLog)
    .overrideProvider(YOUTUBE_CLIENT_FACTORY)
    .useValue(createClient)
    .compile()
  service = moduleRef.get(DiscoveryService)
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await moduleRef?.close()
  moduleRef = undefined
})

const noApiCalls = () => {
  expect(createClient).not.toHaveBeenCalled()
  expect(client.searchChannels).not.toHaveBeenCalled()
  expect(client.getChannels).not.toHaveBeenCalled()
  expect(client.getRecentUploads).not.toHaveBeenCalled()
}

describe('발굴 원본 응답 조회 서비스', () => {
  it('조회 메타데이터에 만료 시각과 본문 읽기 오류를 포함한다', async () => {
    const _id = new ObjectId()
    rawLog.findById.mockResolvedValue({
      _id,
      resource: 'channels',
      status: 502,
      ok: false,
      fetchedAt: T1,
      durationMs: 5,
      bodyReadError: '합성 본문 읽기 실패',
      params: {},
      body: null,
    })

    expect(await service.getRawLog(_id.toHexString())).toEqual({
      id: _id.toHexString(),
      resource: 'channels',
      status: 502,
      ok: false,
      fetchedAt: '2026-12-06T00:00:00.000Z',
      expiresAt: '2027-01-05T00:00:00.000Z',
      durationMs: 5,
      bodyReadError: '합성 본문 읽기 실패',
      params: {},
      body: null,
    })
    expect(rawLog.ensureIndexes).not.toHaveBeenCalled()
  })

  it('저장소 조회 오류 유형이 아닌 오류는 503으로 바꾸지 않는다', async () => {
    const error = new TypeError('합성 프로그래밍 오류')
    rawLog.listByEntityId.mockRejectedValue(error)
    await expect(service.getRawLogList('synthetic01')).rejects.toBe(error)
  })
})

describe('DiscoveryService 사전 점검(API 호출 전)', () => {
  for (const command of ['fetchChannels', 'fetchUploads'] as const) {
    it(`${command}: YOUTUBE_API_KEY가 없으면 실패한다`, async () => {
      vi.stubEnv('YOUTUBE_API_KEY', '  ')
      await compileService()

      await expect(service[command]()).rejects.toThrow(MISSING_API_KEY_MESSAGE)
      expect(repository.checkReady).not.toHaveBeenCalled()
      expect(rawLog.ensureIndexes).not.toHaveBeenCalled()
      noApiCalls()
    })

    it(`${command}: Postgres 사전 점검이 실패하면 Mongo 인덱스 확인·API 호출 없이 실패한다`, async () => {
      repository.checkReady.mockRejectedValue(
        new Error('Postgres 사전 점검 실패(코드 ECONNREFUSED)'),
      )

      await expect(service[command]()).rejects.toThrow('Postgres 사전 점검 실패')
      expect(rawLog.ensureIndexes).not.toHaveBeenCalled()
      noApiCalls()
    })

    it(`${command}: Mongo 인덱스 확인이 실패하면 API를 호출하지 않는다`, async () => {
      rawLog.ensureIndexes.mockRejectedValue(new Error('MongoDB 연결 실패: [REDACTED]'))

      await expect(service[command]()).rejects.toThrow('MongoDB 연결 실패')
      expect(repository.listUploadTargets).not.toHaveBeenCalled()
      noApiCalls()
    })
  }

  it('사전 점검을 통과하면 실행 시점의 키와 원본 로그 저장소로 클라이언트를 만든다', async () => {
    client.searchChannels.mockResolvedValue(list([]))

    await service.fetchChannels()

    expect(createClient).toHaveBeenCalledWith(API_KEY, rawLog)
    expect(repository.checkReady.mock.invocationCallOrder[0]).toBeLessThan(
      rawLog.ensureIndexes.mock.invocationCallOrder[0],
    )
    expect(rawLog.ensureIndexes.mock.invocationCallOrder[0]).toBeLessThan(
      client.searchChannels.mock.invocationCallOrder[0],
    )
  })
})

describe('DiscoveryService.fetchChannels', () => {
  it('채널 판정을 channels.list 원본의 fetchedAt으로 저장하고 요약을 돌려준다', async () => {
    client.searchChannels.mockResolvedValue(
      list([
        { id: { channelId: 'UCsynthA' } },
        { id: { channelId: 'UCsynthA' } },
        { id: { channelId: 'UCsynthB' } },
        { id: {} },
      ]),
    )
    client.getChannels.mockResolvedValue(
      list(
        [
          syntheticChannel({ id: 'UCsynthA' }),
          syntheticChannel({ id: 'UCsynthB', subscriberCount: '10' }),
        ],
        T2,
      ),
    )
    repository.upsertChannels.mockResolvedValue(1)

    const result = await service.fetchChannels()

    expect(client.getChannels).toHaveBeenCalledWith(['UCsynthA', 'UCsynthB'])
    const [channels, fetchedAt] = repository.upsertChannels.mock.calls[0]
    expect(fetchedAt).toBe(T2)
    expect(channels.map((channel: { evaluatedAt: Date }) => channel.evaluatedAt)).toEqual([T2, T2])
    expect(result).toEqual({
      searchCount: 4,
      uniqueChannelCount: 2,
      evaluatedCount: 2,
      counts: { pass: 1, review: 0, reject: 1 },
      written: 1,
      estimatedQuotaUnits: 101,
    })
  })

  it('검색 결과에 채널 ID가 없으면 channels.list·DB 저장 없이 쿼터 100으로 끝난다', async () => {
    client.searchChannels.mockResolvedValue(list([{ id: {} }]))

    const result = await service.fetchChannels()

    expect(client.getChannels).not.toHaveBeenCalled()
    expect(repository.upsertChannels).not.toHaveBeenCalled()
    expect(result).toMatchObject({ uniqueChannelCount: 0, written: 0, estimatedQuotaUnits: 100 })
  })

  it('원본 저장 실패·quotaExceeded·DB 실패는 그대로 던진다', async () => {
    client.searchChannels.mockRejectedValueOnce(new RawLogSaveError('MongoDB 저장 실패'))
    await expect(service.fetchChannels()).rejects.toBeInstanceOf(RawLogSaveError)
    expect(client.getChannels).not.toHaveBeenCalled()
    expect(repository.upsertChannels).not.toHaveBeenCalled()

    client.searchChannels.mockRejectedValueOnce(new YouTubeQuotaExceededError('쿼터 초과'))
    await expect(service.fetchChannels()).rejects.toBeInstanceOf(YouTubeQuotaExceededError)

    client.searchChannels.mockResolvedValue(list([{ id: { channelId: 'UCsynthA' } }]))
    client.getChannels.mockResolvedValue(list([syntheticChannel({ id: 'UCsynthA' })]))
    repository.upsertChannels.mockRejectedValue(
      new DbWriteError('channel_candidates', 'upsert', '23505'),
    )
    await expect(service.fetchChannels()).rejects.toBeInstanceOf(DbWriteError)
  })

  it('검색은 성공했지만 채널 상세(channels) 원본 저장이 실패하면 Postgres에 쓰지 않고 그대로 던진다', async () => {
    client.searchChannels.mockResolvedValue(list([{ id: { channelId: 'UCsynthA' } }]))
    client.getChannels.mockRejectedValue(new RawLogSaveError('MongoDB 저장 실패'))

    await expect(service.fetchChannels()).rejects.toBeInstanceOf(RawLogSaveError)
    expect(client.getChannels).toHaveBeenCalledOnce()
    expect(repository.upsertChannels).not.toHaveBeenCalled()
  })
})

describe('DiscoveryService.fetchUploads', () => {
  const targets = [
    { channelId: 'UCsynthA', playlistId: 'UUsynthA' },
    { channelId: 'UCsynthB', playlistId: 'UUsynthB' },
    { channelId: 'UCsynthC', playlistId: 'UUsynthC' },
  ]

  beforeEach(() => {
    repository.listUploadTargets.mockResolvedValue(targets)
    repository.upsertVideos.mockImplementation(
      async (_id: string, videos: unknown[]) => videos.length,
    )
  })

  it('영상을 playlistItems 원본의 fetchedAt으로 저장하고, 일반 API 오류는 기록 후 계속한다', async () => {
    client.getRecentUploads
      .mockResolvedValueOnce(list([playlistItem('vA1'), playlistItem('vA2'), {}], T1))
      .mockRejectedValueOnce(new Error('YouTube API playlistItems 404'))
      .mockResolvedValueOnce(list([playlistItem('vC1')], T2))

    const result = await service.fetchUploads()

    expect(
      repository.upsertVideos.mock.calls.map(([id, videos, at]) => [id, videos.length, at]),
    ).toEqual([
      ['UCsynthA', 2, T1],
      ['UCsynthC', 1, T2],
    ])
    expect(result).toEqual({
      targetCount: 3,
      succeeded: 2,
      failures: [{ channelId: 'UCsynthB', reason: 'YouTube API playlistItems 404' }],
      videoCount: 3,
      calls: 3,
      quotaStop: null,
    })
  })

  it('quotaExceeded면 그 채널에서 멈추고 중단 위치를 돌려준다', async () => {
    client.getRecentUploads
      .mockResolvedValueOnce(list([playlistItem('vA1')]))
      .mockRejectedValueOnce(new YouTubeQuotaExceededError('쿼터 초과'))

    const result = await service.fetchUploads()

    expect(client.getRecentUploads).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({
      succeeded: 1,
      calls: 2,
      quotaStop: { message: '쿼터 초과', at: 2 },
    })
  })

  it('원본 저장 실패와 DB 실패는 남은 채널을 호출하지 않고 전체 중단한다', async () => {
    client.getRecentUploads.mockRejectedValueOnce(new RawLogSaveError('MongoDB 저장 실패'))
    await expect(service.fetchUploads()).rejects.toBeInstanceOf(RawLogSaveError)
    expect(client.getRecentUploads).toHaveBeenCalledTimes(1)
    expect(repository.upsertVideos).not.toHaveBeenCalled()

    client.getRecentUploads.mockReset()
    client.getRecentUploads.mockResolvedValue(list([playlistItem('vA1')]))
    repository.upsertVideos.mockRejectedValueOnce(
      new DbWriteError('channel_videos', 'upsert', '23503'),
    )
    await expect(service.fetchUploads()).rejects.toBeInstanceOf(DbWriteError)
    expect(client.getRecentUploads).toHaveBeenCalledTimes(1)
  })
})

describe('DiscoveryService.reevaluate', () => {
  it('API 키·Mongo 없이 저장된 입력으로 재판정하고, 건너뛴 채널은 이전 판정으로 집계한다', async () => {
    vi.stubEnv('YOUTUBE_API_KEY', '')
    await compileService()
    const stored = (
      id: string,
      decision: 'pass' | 'review' | 'reject',
      subscriberCount: string,
    ) => ({
      input: syntheticChannel({ id, subscriberCount }),
      decision,
      lastFetchedAt: T1,
    })
    // A: reject → pass로 바뀜(갱신), B: reject → pass지만 건너뜀, C: pass 유지
    repository.listForReevaluation.mockResolvedValue([
      stored('UCsynthA', 'reject', '5000'),
      stored('UCsynthB', 'reject', '5000'),
      stored('UCsynthC', 'pass', '5000'),
    ])
    repository.updateEvaluations.mockResolvedValue({
      updatedIds: ['UCsynthA', 'UCsynthC'],
      skipped: 1,
    })

    const result = await service.reevaluate()

    expect(repository.checkReady).not.toHaveBeenCalled()
    expect(rawLog.ensureIndexes).not.toHaveBeenCalled()
    noApiCalls()
    expect(
      repository.updateEvaluations.mock.calls[0][0].map(
        (item: { channel: { channelId: string }; lastFetchedAt: Date }) => [
          item.channel.channelId,
          item.lastFetchedAt,
        ],
      ),
    ).toEqual([
      ['UCsynthA', T1],
      ['UCsynthB', T1],
      ['UCsynthC', T1],
    ])
    expect(result).toEqual({
      ruleVersion: 'v1',
      evaluatedCount: 3,
      updatedCount: 2,
      skipped: 1,
      changedCount: 1,
      before: { pass: 1, review: 0, reject: 2 },
      after: { pass: 2, review: 0, reject: 1 },
    })
  })
})
