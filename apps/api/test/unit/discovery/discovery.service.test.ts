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
  YouTubeQuotaExceededError,
} from '../../../src/common/youtube/youtube-list.client.js'
import { YouTubeRawLogRepository } from '../../../src/common/youtube/youtube-raw-log.repository.js'
import { YOUTUBE_CLIENT_FACTORY } from '../../../src/modules/discovery/client/youtube-discovery.client.js'
import { DiscoveryModule } from '../../../src/modules/discovery/discovery.module.js'
import {
  DiscoveryService,
  MISSING_API_KEY_MESSAGE,
} from '../../../src/modules/discovery/discovery.service.js'
import { DiscoveryRepository } from '../../../src/modules/discovery/repository/discovery.repository.js'
import { syntheticChannel } from '../../fixtures/youtube/channels.js'

const API_KEY = 'synthetic-ingest-key-0001'
const RUN_ID = '00000000-0000-4000-8000-000000000001'
const T1 = new Date('2026-12-06T00:00:00.000Z')
const T2 = new Date('2026-12-06T00:01:00.000Z')

const repository = {
  checkReady: vi.fn(),
  startRun: vi.fn(),
  saveFetchResult: vi.fn(),
  saveManualApproval: vi.fn<DiscoveryRepository['saveManualApproval']>(),
  failRun: vi.fn(),
  upsertVideos: vi.fn(),
  listUploadTargets: vi.fn(),
  listForReevaluation: vi.fn(),
  updateEvaluations: vi.fn(),
}
const rawLog = { ensureIndexes: vi.fn(), save: vi.fn(), listByEntityId: vi.fn(), findById: vi.fn() }
const client = {
  searchChannels: vi.fn(),
  getChannels: vi.fn(),
  findChannel: vi.fn(),
  getRecentUploads: vi.fn(),
}
const createClient = vi.fn(() => client)

let moduleRef: TestingModule | undefined
let service: DiscoveryService

beforeEach(async () => {
  vi.resetAllMocks()
  createClient.mockImplementation(() => client)
  repository.checkReady.mockResolvedValue(undefined)
  rawLog.ensureIndexes.mockResolvedValue(undefined)
  repository.startRun.mockResolvedValue(RUN_ID)
  repository.failRun.mockResolvedValue(undefined)
  vi.stubEnv('YOUTUBE_API_KEY', API_KEY)
  await compileService()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await moduleRef?.close()
  moduleRef = undefined
})

describe('관리자 채널 직접 추가', () => {
  const channelId = 'UCabcdefghijklmnopqrstuv'
  const title = '합성 채널'
  const admin = 'synthetic-admin'

  it('조회 결과가 없으면 404로 끝내고 후보를 저장하지 않는다', async () => {
    client.findChannel.mockResolvedValue({ channel: null, fetchedAt: T1 })
    await expect(service.addManualChannel({ input: '@synthetic' }, admin)).rejects.toMatchObject({
      status: 404,
      message: '채널을 찾을 수 없습니다',
    })
    expect(client.findChannel).toHaveBeenCalledExactlyOnceWith({ forHandle: '@synthetic' })
    expect(client.searchChannels).not.toHaveBeenCalled()
    expect(repository.saveManualApproval).not.toHaveBeenCalled()
  })

  it('이미 승인된 채널을 안내한다', async () => {
    client.findChannel.mockResolvedValue({
      channel: syntheticChannel({ id: channelId, title }),
      fetchedAt: T1,
    })
    repository.saveManualApproval.mockResolvedValue('already_approved')
    expect(await service.addManualChannel({ input: channelId }, admin)).toEqual({
      result: 'already_approved',
      channelId,
      title,
    })
  })

  it('이전 거절은 확인 없이 변경하지 않는다', async () => {
    client.findChannel.mockResolvedValue({
      channel: syntheticChannel({ id: channelId, title }),
      fetchedAt: T1,
    })
    repository.saveManualApproval.mockResolvedValue('previously_rejected')
    await expect(service.addManualChannel({ input: channelId }, admin)).rejects.toMatchObject({
      status: 409,
    })
    expect(repository.saveManualApproval).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      false,
    )
  })

  it('이전 거절을 확인하면 새 승인과 메모를 저장한다', async () => {
    client.findChannel.mockResolvedValue({
      channel: syntheticChannel({ id: channelId, title }),
      fetchedAt: T1,
    })
    repository.saveManualApproval.mockResolvedValue('approved')
    expect(
      await service.addManualChannel(
        { input: channelId, note: '  합성 메모  ', confirmRejected: true },
        admin,
      ),
    ).toEqual({ result: 'approved', channelId, title })
    expect(repository.saveManualApproval).toHaveBeenCalledWith(
      expect.objectContaining({ channelId }),
      {
        status: 'approved',
        reasonCode: null,
        reasonText: '관리자 직접 추가 — 합성 메모',
        requestKey: expect.any(String),
        reviewedBy: admin,
      },
      true,
    )
  })

  it('2차 판정이 없으면 1차 거절 결과도 저장하고 승인한다', async () => {
    client.findChannel.mockResolvedValue({
      channel: syntheticChannel({ id: channelId, title, subscriberCount: '10' }),
      fetchedAt: T1,
    })
    repository.saveManualApproval.mockResolvedValue('approved')
    expect(await service.addManualChannel({ input: channelId }, admin)).toEqual({
      result: 'approved',
      channelId,
      title,
    })
    expect(client.findChannel).toHaveBeenCalledExactlyOnceWith({ id: channelId })
    expect(repository.saveManualApproval).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'reject', evaluatedAt: T1 }),
      expect.objectContaining({ reasonText: '관리자 직접 추가', status: 'approved' }),
      false,
    )
  })
})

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
})

describe('DiscoveryService 사전 점검(API 호출 전)', () => {
  // 두 수집 명령은 같은 사전 점검(#preflight)을 거친다. 단계별 실패는 fetchChannels로 본다
  it('YOUTUBE_API_KEY가 없으면 실패한다(fetchChannels·fetchUploads)', async () => {
    vi.stubEnv('YOUTUBE_API_KEY', '  ')
    await compileService()

    await expect(service.fetchChannels()).rejects.toThrow(MISSING_API_KEY_MESSAGE)
    await expect(service.fetchUploads()).rejects.toThrow(MISSING_API_KEY_MESSAGE)
    expect(repository.checkReady).not.toHaveBeenCalled()
    expect(repository.startRun).not.toHaveBeenCalled()
    expect(repository.listUploadTargets).not.toHaveBeenCalled()
    expect(rawLog.ensureIndexes).not.toHaveBeenCalled()
    expectNoApiCalls()
  })

  it('Postgres 사전 점검이 실패하면 Mongo 인덱스 확인·API 호출 없이 실패한다', async () => {
    repository.checkReady.mockRejectedValue(new Error('Postgres 사전 점검 실패(코드 ECONNREFUSED)'))

    await expect(service.fetchChannels()).rejects.toThrow('Postgres 사전 점검 실패')
    expect(rawLog.ensureIndexes).not.toHaveBeenCalled()
    expect(repository.startRun).not.toHaveBeenCalled()
    expectNoApiCalls()
  })

  it('Mongo 인덱스 확인이 실패하면 API를 호출하지 않는다', async () => {
    rawLog.ensureIndexes.mockRejectedValue(new Error('MongoDB 연결 실패: [REDACTED]'))

    await expect(service.fetchChannels()).rejects.toThrow('MongoDB 연결 실패')
    expect(repository.startRun).not.toHaveBeenCalled()
    expectNoApiCalls()
  })

  it('사전 점검을 통과하면 실행 시점의 키와 원본 로그 저장소로 클라이언트를 만들고, 첫 API 호출 전에 실행 시작을 기록한다', async () => {
    client.searchChannels.mockResolvedValue(list([]))
    repository.saveFetchResult.mockResolvedValue({ inserted: 0, updated: 0, skipped: 0 })

    await service.fetchChannels()

    expect(createClient).toHaveBeenCalledWith(API_KEY, rawLog)
    const order = [
      repository.checkReady,
      rawLog.ensureIndexes,
      repository.startRun,
      createClient,
      client.searchChannels,
    ].map((mock) => mock.mock.invocationCallOrder[0])
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(repository.startRun).toHaveBeenCalledOnce()
  })

  it('fetchChannels: 실행 시작 기록이 실패하면 YouTube API를 호출하지 않고 그 오류를 던진다', async () => {
    const error = new DbWriteError('runs', '시작 기록', 'ECONNREFUSED')
    repository.startRun.mockRejectedValue(error)

    await expect(service.fetchChannels()).rejects.toBe(error)
    expectNoApiCalls()
    expect(repository.saveFetchResult).not.toHaveBeenCalled()
    expect(repository.failRun).not.toHaveBeenCalled()
  })
})

describe('DiscoveryService.fetchChannels', () => {
  it('후보 저장과 성공 집계를 channels.list 원본의 fetchedAt으로 한 번에 기록하고, written은 신규+갱신이다', async () => {
    client.searchChannels.mockResolvedValue(
      list([
        { id: { channelId: 'UCsynthA' } },
        { id: { channelId: 'UCsynthA' } },
        { id: { channelId: 'UCsynthB' } },
        { id: { channelId: 'UCsynthGone' } },
        { id: {} },
      ]),
    )
    // 상세 응답에 UCsynthGone이 없다: 저장 건수에 들어가지 않는다
    client.getChannels.mockResolvedValue(
      list(
        [
          syntheticChannel({ id: 'UCsynthA' }),
          syntheticChannel({ id: 'UCsynthB', subscriberCount: '10' }),
        ],
        T2,
      ),
    )
    repository.saveFetchResult.mockResolvedValue({ inserted: 1, updated: 0, skipped: 1 })

    const result = await service.fetchChannels()

    expect(client.getChannels).toHaveBeenCalledWith(['UCsynthA', 'UCsynthB', 'UCsynthGone'])
    const [runId, channels, fetchedAt, summary] = repository.saveFetchResult.mock.calls[0]
    expect([runId, fetchedAt]).toEqual([RUN_ID, T2])
    expect(channels.map((channel: { evaluatedAt: Date }) => channel.evaluatedAt)).toEqual([T2, T2])
    expect(summary).toEqual({
      searchCount: 5,
      uniqueChannelCount: 3,
      evaluatedCount: 2,
      estimatedQuotaUnits: 101,
    })
    expect(result).toEqual({
      searchCount: 5,
      uniqueChannelCount: 3,
      evaluatedCount: 2,
      counts: { pass: 1, review: 0, reject: 1 },
      written: 1,
      estimatedQuotaUnits: 101,
      nextPageToken: null,
    })
    expect(repository.failRun).not.toHaveBeenCalled()
  })

  it('검색 결과에 채널 ID가 없어도 channels.list 없이 확인한 0과 쿼터 100으로 성공을 기록한다', async () => {
    client.searchChannels.mockResolvedValue(list([{ id: {} }]))
    repository.saveFetchResult.mockResolvedValue({ inserted: 0, updated: 0, skipped: 0 })

    const result = await service.fetchChannels()

    expect(client.getChannels).not.toHaveBeenCalled()
    expect(repository.saveFetchResult).toHaveBeenCalledWith(RUN_ID, [], null, {
      searchCount: 1,
      uniqueChannelCount: 0,
      evaluatedCount: 0,
      estimatedQuotaUnits: 100,
    })
    expect(result).toMatchObject({ uniqueChannelCount: 0, written: 0, estimatedQuotaUnits: 100 })
  })

  const unknown = { searchCount: null, uniqueChannelCount: null, evaluatedCount: null }
  const afterSearch = { searchCount: 1, uniqueChannelCount: 1, evaluatedCount: null }

  it.each([
    {
      name: '검색 원본 저장 실패',
      arrange: () =>
        client.searchChannels.mockRejectedValue(new RawLogSaveError('MongoDB 저장 실패')),
      errorType: RawLogSaveError,
      failure: { stage: 'search', code: 'raw_log_save_failed', ...unknown },
    },
    {
      name: '검색 quotaExceeded',
      arrange: () =>
        client.searchChannels.mockRejectedValue(new YouTubeQuotaExceededError('쿼터 초과')),
      errorType: YouTubeQuotaExceededError,
      failure: { stage: 'search', code: 'quota_exceeded', ...unknown },
    },
    {
      name: '검색 일반 API 오류',
      arrange: () =>
        client.searchChannels.mockRejectedValue(new Error('YouTube search.list 실패(500)')),
      errorType: Error,
      failure: { stage: 'search', code: 'youtube_api_error', ...unknown },
    },
    {
      name: '채널 상세 원본 저장 실패',
      arrange: () => {
        client.searchChannels.mockResolvedValue(list([{ id: { channelId: 'UCsynthA' } }]))
        client.getChannels.mockRejectedValue(new RawLogSaveError('MongoDB 저장 실패'))
      },
      errorType: RawLogSaveError,
      failure: { stage: 'channels', code: 'raw_log_save_failed', ...afterSearch },
    },
    {
      name: '후보·성공 기록 트랜잭션 실패',
      arrange: () => {
        client.searchChannels.mockResolvedValue(list([{ id: { channelId: 'UCsynthA' } }]))
        client.getChannels.mockResolvedValue(list([syntheticChannel({ id: 'UCsynthA' })]))
        repository.saveFetchResult.mockRejectedValue(new DbWriteError('runs', '성공 기록', '23505'))
      },
      errorType: DbWriteError,
      failure: { stage: 'save', code: 'db_write_failed', ...afterSearch, evaluatedCount: 1 },
    },
  ])(
    '$name: 원래 오류를 던지고 실패 단계·코드와 확인한 건수만 기록한다(모르는 값은 null)',
    async ({ arrange, errorType, failure }) => {
      arrange()

      await expect(service.fetchChannels()).rejects.toBeInstanceOf(errorType)

      expect(repository.failRun).toHaveBeenCalledExactlyOnceWith(RUN_ID, failure)
      if (failure.stage !== 'save') expect(repository.saveFetchResult).not.toHaveBeenCalled()
      if (failure.stage === 'search') expect(client.getChannels).not.toHaveBeenCalled()
    },
  )

  it('실패 기록 저장도 실패하면 원래 오류를 그대로 던진다(실행 행은 종료 미확인으로 남음)', async () => {
    const original = new YouTubeQuotaExceededError('쿼터 초과')
    client.searchChannels.mockRejectedValue(original)
    repository.failRun.mockRejectedValue(new DbWriteError('runs', '실패 기록', 'ECONNREFUSED'))

    await expect(service.fetchChannels()).rejects.toBe(original)
    expect(repository.failRun).toHaveBeenCalledOnce()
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
    function stored(id: string, decision: 'pass' | 'review' | 'reject', subscriberCount: string) {
      return {
        input: syntheticChannel({ id, subscriberCount }),
        decision,
        lastFetchedAt: T1,
      }
    }
    repository.listForReevaluation.mockResolvedValue([
      stored('UCsynthA', 'pass', '5000'),
      stored('UCsynthB', 'pass', '5000'),
      stored('UCsynthC', 'pass', '15000'),
    ])
    repository.updateEvaluations.mockResolvedValue({
      updatedIds: ['UCsynthA', 'UCsynthC'],
      skipped: 1,
    })

    const result = await service.reevaluate()

    expect(repository.checkReady).not.toHaveBeenCalled()
    expect(rawLog.ensureIndexes).not.toHaveBeenCalled()
    expectNoApiCalls()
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
      ruleVersion: 'v2',
      evaluatedCount: 3,
      updatedCount: 2,
      skipped: 1,
      changedCount: 1,
      before: { pass: 3, review: 0, reject: 0 },
      after: { pass: 2, review: 0, reject: 1 },
    })
  })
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

function expectNoApiCalls(): void {
  expect(createClient).not.toHaveBeenCalled()
  expect(client.searchChannels).not.toHaveBeenCalled()
  expect(client.getChannels).not.toHaveBeenCalled()
  expect(client.getRecentUploads).not.toHaveBeenCalled()
}

function list<T>(items: T[], fetchedAt = T1) {
  return { data: { items }, fetchedAt }
}

function playlistItem(videoId: string) {
  return {
    snippet: { title: `합성 영상 ${videoId}` },
    contentDetails: { videoId, videoPublishedAt: '2026-12-01T00:00:00Z' },
  }
}
