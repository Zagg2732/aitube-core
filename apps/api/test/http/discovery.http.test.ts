// 실제 AppModule 배선에서 리포지토리·Mongo 클라이언트만 가짜로 바꿔(overrideProvider) 관리자 discovery API의 응답을 확인한다.
// 관리자 API라 합성 관리자 자격증명으로 실제 로그인해 받은 세션 토큰을 보낸다(인증 자체는 admin-auth.http.test.ts).
// 실제 PG는 test/db.
import type {
  ApprovedChannelListResponse,
  ChannelCollectionStatus,
  ChannelProfile,
  DiscoveryPreviewResponse,
  HumanReviewHistoryResponse,
  HumanReviewResult,
} from '@aitube/contracts'
import { type INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { MONGO_CLIENT, MONGO_URI } from '../../src/common/mongo/mongo.module.js'
import { RAW_LOG_TTL_SECONDS } from '../../src/common/youtube/youtube-raw-log.repository.js'
import {
  YOUTUBE_CLIENT_FACTORY,
  YouTubeDiscoveryClient,
} from '../../src/modules/discovery/client/youtube-discovery.client.js'
import { DISCOVERY_SEARCH_DEFAULTS } from '../../src/modules/discovery/domain/discovery-search.js'
import {
  type ApprovedChannelRow,
  type DiscoveryPreviewData,
  DiscoveryRepository,
  type HumanLabelInput,
  type HumanLabelSaveResult,
} from '../../src/modules/discovery/repository/discovery.repository.js'
import type {
  ChannelRow,
  HumanLabelRow,
  VideoRow,
} from '../../src/modules/discovery/repository/discovery-row.mapper.js'
import { PipelineChannelCollectionService } from '../../src/modules/pipeline/pipeline.service.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'
import { syntheticChannel } from '../fixtures/youtube/channels.js'

/** 로그에 실리면 안 되는 비밀·원인 원문 */
const LOGGED_SECRET_PATTERN = /synthetic-password|원인 원문/
/** 응답에 실리면 안 되는 접속 오류 세부 */
const CONNECTION_DETAIL_PATTERN = /ECONNREFUSED|5432|secret/

let loadPreview: () => Promise<DiscoveryPreviewData>
const addHumanLabel = vi.fn<(input: HumanLabelInput) => Promise<HumanLabelSaveResult>>()
const listHumanLabels =
  vi.fn<(channelId: string, limit: number) => Promise<HumanLabelRow[] | null>>()
const listApprovedChannels = vi.fn<() => Promise<ApprovedChannelRow[]>>()
const listVideoJobStates = vi.fn<PipelineRepository['listVideoJobStates']>()
const checkReady = vi.fn<DiscoveryRepository['checkReady']>()
const startRun = vi.fn<DiscoveryRepository['startRun']>()
const saveFetchResult = vi.fn<DiscoveryRepository['saveFetchResult']>()
const saveManualApproval = vi.fn<DiscoveryRepository['saveManualApproval']>()
const failRun = vi.fn<DiscoveryRepository['failRun']>()
const listUploadTargets = vi.fn<DiscoveryRepository['listUploadTargets']>()
const listApprovedChannelIds = vi.fn<DiscoveryRepository['listApprovedChannelIds']>()
const youtubeFetch = vi.fn<typeof fetch>()
const fakeRepository = {
  loadPreview: () => loadPreview(),
  addHumanLabel,
  listHumanLabels,
  listApprovedChannels,
  checkReady,
  startRun,
  saveFetchResult,
  saveManualApproval,
  failRun,
  listUploadTargets,
  listApprovedChannelIds,
}

const entityId = `UC${'a'.repeat(22)}`
const videoId = 'synthetic01'
const objectId = new ObjectId('abcdef0123456789abcdef01')
const rawDocument = {
  _id: objectId,
  entityIds: [entityId, videoId],
  resource: 'channels',
  status: 200,
  ok: true,
  fetchedAt: new Date('2026-12-01T00:00:00Z'),
  durationMs: 1,
  body: { items: ['합성 원본'] },
  params: { part: 'snippet' },
}
const cursor = { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() }
const collection = {
  find: vi.fn(),
  findOne: vi.fn(),
  createIndex: vi.fn(),
  listIndexes: vi.fn(),
  insertOne: vi.fn(),
}
const mongoClient = {
  connect: vi.fn(),
  db: () => ({ collection: () => collection }),
  close: vi.fn(),
}
const mongoUri = 'mongodb://synthetic-user:synthetic-password@127.0.0.1:1'

let app: INestApplication
let previewUrl: URL
let rawUrl: URL
let sessionToken: string

beforeAll(async () => {
  vi.stubEnv('ADMIN_USERNAME', 'synthetic-admin')
  vi.stubEnv('ADMIN_PASSWORD', 'synthetic-password-0001')
  vi.stubEnv('YOUTUBE_API_KEY', 'synthetic-key')
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DiscoveryRepository)
    .useValue(fakeRepository)
    .overrideProvider(PipelineRepository)
    .useValue({ listVideoJobStates })
    .overrideProvider(MONGO_CLIENT)
    .useValue(mongoClient)
    .overrideProvider(MONGO_URI)
    .useValue(mongoUri)
    .overrideProvider(YOUTUBE_CLIENT_FACTORY)
    .useValue(
      (...args: [string, ConstructorParameters<typeof YouTubeDiscoveryClient>[1]]) =>
        new YouTubeDiscoveryClient(...args, youtubeFetch),
    )
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  previewUrl = new URL('/admin/discovery/preview', await app.getUrl())
  rawUrl = new URL('/admin/discovery/raw', previewUrl)
  vi.unstubAllEnvs()
  const login = await fetch(new URL('/admin/auth/login', previewUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'synthetic-admin', password: 'synthetic-password-0001' }),
  })
  sessionToken = ((await login.json()) as { token: string }).token
})

describe('관리자 수집 버튼 API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    collection.listIndexes.mockReturnValue({
      toArray: async () => [{ key: { fetchedAt: 1 }, expireAfterSeconds: RAW_LOG_TTL_SECONDS }],
    })
    startRun.mockResolvedValue('synthetic-run')
    saveFetchResult.mockResolvedValue({ inserted: 0, updated: 0, skipped: 0 })
    listUploadTargets.mockResolvedValue([])
    youtubeFetch.mockReset()
  })

  it('검색 기본값과 허용 목록을 관리자에게만 반환한다', async () => {
    const url = collectionUrl('searches/defaults')
    expect((await fetch(url)).status).toBe(401)
    const response = await adminFetch(url)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ...DISCOVERY_SEARCH_DEFAULTS,
      orders: ['relevance', 'date', 'viewCount', 'videoCount'],
      topicIds: ['/m/07c1v', null],
    })
    expect(checkReady).not.toHaveBeenCalled()
  })

  it.each(['searches', 'uploads', 'channels/approved/collections', 'channels/manual'])(
    '%s는 관리자 세션이 없으면 401을 반환한다',
    async (path) => {
      expect((await fetch(collectionUrl(path), { method: 'POST' })).status).toBe(401)
      expect(checkReady).not.toHaveBeenCalled()
      expect(listApprovedChannelIds).not.toHaveBeenCalled()
    },
  )

  it('형식이 다른 직접 추가 본문은 YouTube 요청 전에 400으로 반환한다', async () => {
    const response = await postCollection('channels/manual', { input: 123 })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      message: ['핸들(@…)이나 채널 ID(UC…)로 입력해 주세요'],
    })
    expect(checkReady).not.toHaveBeenCalled()
    expect(youtubeFetch).not.toHaveBeenCalled()
  })

  it('이전 거절에 대한 확인이 필요하면 409에 코드·채널 ID·제목을 싣는다', async () => {
    const title = '거절된 합성 채널'
    youtubeFetch.mockResolvedValue(
      Response.json({ items: [syntheticChannel({ id: entityId, title })] }),
    )
    saveManualApproval.mockResolvedValue('previously_rejected')
    const response = await postCollection('channels/manual', { input: '@synthetic' })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      code: 'PREVIOUSLY_REJECTED',
      channelId: entityId,
      title,
    })
  })

  it('YouTube가 items를 생략한 200 응답을 보내면 직접 추가는 404를 반환한다', async () => {
    const body = {
      kind: 'youtube#channelListResponse',
      pageInfo: { totalResults: 0, resultsPerPage: 5 },
    }
    youtubeFetch.mockResolvedValue(Response.json(body))

    const response = await postCollection('channels/manual', { input: entityId })

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ message: '채널을 찾을 수 없습니다' })
    expect(collection.insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: 'channels',
        params: expect.objectContaining({ id: entityId }),
        body,
      }),
    )
    expect(saveManualApproval).not.toHaveBeenCalled()
  })

  it.each([
    { query: 'x'.repeat(501) },
    { query: '  ' },
    { order: 'rating' },
    { regionCode: 'kr' },
    { relevanceLanguage: 'korean' },
    { topicId: '/m/other' },
    { topicId: undefined },
    { pageToken: 'bad+token' },
    { pageToken: 'p'.repeat(1025) },
    { pageToken: null },
  ])('유효하지 않은 검색 요청은 수집 전에 거부한다 (%j)', async (override) => {
    const response = await postCollection('searches', { ...DISCOVERY_SEARCH_DEFAULTS, ...override })
    expect(response.status).toBe(400)
    expect(checkReady).not.toHaveBeenCalled()
  })

  it('검색 실행에는 토큰 사용 여부와 파라미터를 기록하고 다음 페이지 토큰을 응답한다', async () => {
    youtubeFetch.mockResolvedValue(Response.json({ items: [], nextPageToken: 'synthetic_next' }))
    const searchParams = {
      query: '합성 질의',
      order: 'date',
      regionCode: 'US',
      relevanceLanguage: 'zh-TW',
      topicId: null,
    }
    const response = await postCollection('searches', {
      ...searchParams,
      pageToken: 'synthetic_page',
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      nextPageToken: 'synthetic_next',
      estimatedQuotaUnits: 100,
    })
    expect(startRun).toHaveBeenCalledWith(searchParams.query, {
      ...searchParams,
      hasPageToken: true,
    })
  })

  it('YouTube가 페이지 토큰을 거부하면 만료 코드로 응답하고 후보를 저장하지 않는다', async () => {
    youtubeFetch.mockResolvedValue(
      Response.json(
        {
          error: { errors: [{ reason: 'invalidPageToken' }], message: '거부: synthetic_page' },
        },
        { status: 400 },
      ),
    )
    const response = await postCollection('searches', {
      ...DISCOVERY_SEARCH_DEFAULTS,
      pageToken: 'synthetic_page',
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'PAGE_TOKEN_EXPIRED' })
    expect(failRun).toHaveBeenCalledWith(
      'synthetic-run',
      expect.objectContaining({ stage: 'search', code: 'youtube_api_error' }),
    )
    expect(saveFetchResult).not.toHaveBeenCalled()
  })

  it('심사용 영상 버튼은 저장된 영상이 없는 대상만 요청한다', async () => {
    const response = await postCollection('uploads')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      targetCount: 0,
      succeeded: 0,
      failures: [],
      videoCount: 0,
      calls: 0,
      estimatedQuotaUnits: 0,
      quotaStop: null,
    })
    expect(listUploadTargets).toHaveBeenCalledWith(true)
  })

  it('승인 채널을 순차 수동 수집하고 채널별 상태와 영상 수를 반환한다', async () => {
    listApprovedChannelIds.mockResolvedValue(['UC_a', 'UC_b'])
    let isFirstCollected = false
    const collect = vi
      .spyOn(app.get(PipelineChannelCollectionService), 'collectChannel')
      .mockImplementationOnce(async () => {
        await Promise.resolve()
        isFirstCollected = true
        return {
          status: 'collected',
          collectionId: 1,
          videoCount: 2,
          jobs: { created: 2, requeued: 0, skipped: 0 },
          quotaUnits: 2,
        }
      })
      .mockImplementationOnce(async () => {
        expect(isFirstCollected).toBe(true)
        return { status: 'busy' }
      })
    try {
      const response = await postCollection('channels/approved/collections')
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        items: [
          { channelId: 'UC_a', status: 'collected', videoCount: 2 },
          { channelId: 'UC_b', status: 'busy', videoCount: 0 },
        ],
      })
      expect(collect.mock.calls).toEqual([
        ['UC_a', 'manual'],
        ['UC_b', 'manual'],
      ])
    } finally {
      collect.mockRestore()
    }
  })
})

function collectionUrl(path: string): URL {
  return new URL(`/admin/discovery/${path}`, previewUrl)
}

function postCollection(path: string, body?: object): Promise<Response> {
  return fetch(collectionUrl(path), {
    method: 'POST',
    headers: { authorization: `Bearer ${sessionToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

afterAll(async () => {
  await app?.close()
})

beforeEach(() => {
  mongoClient.connect.mockReset().mockResolvedValue(undefined)
  collection.find.mockReset().mockReturnValue(cursor)
  collection.findOne.mockReset().mockResolvedValue(rawDocument)
  cursor.sort.mockReset().mockReturnValue(cursor)
  cursor.limit.mockReset().mockReturnValue(cursor)
  cursor.toArray.mockReset().mockResolvedValue([rawDocument])
  loadPreview = async () => ({
    summary: { total: 2, pass: 1, review: 0, reject: 1 },
    channels: [
      {
        ...channelRow('UCpass', 'pass'),
        recentVideos: [videoRow('UCpass', 'v1')],
        humanReview: { ...humanLabelRow({ reasonText: '합성 직접 사유' }), status: 'approved' },
        humanReviewCount: 3,
      },
      // REJECT인데 영상이 섞여 와도 응답에서는 빈 배열이어야 한다
      {
        ...channelRow('UCreject', 'reject'),
        recentVideos: [videoRow('UCreject', 'vr1')],
        humanReview: null,
        humanReviewCount: 0,
      },
    ],
  })
})

describe('원본 응답 조회', () => {
  it('채널과 영상 식별자를 허용하고 목록에는 선택한 메타데이터만 반환한다', async () => {
    const expected = {
      id: objectId.toHexString(),
      resource: 'channels',
      status: 200,
      ok: true,
      fetchedAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2026-12-31T00:00:00.000Z',
      durationMs: 1,
    }
    for (const id of [entityId, videoId]) {
      const url = new URL(rawUrl)
      url.searchParams.set('entityId', id)
      const response = await adminFetch(url)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ entityId: id, items: [expected] })
      expect(collection.find).toHaveBeenLastCalledWith(
        { entityIds: id },
        { projection: { body: 0, params: 0, entityIds: 0 } },
      )
    }
    expect(mongoClient.connect).toHaveBeenCalledTimes(2)
    expect(collection.createIndex).not.toHaveBeenCalled()
    expect(collection.listIndexes).not.toHaveBeenCalled()
  })

  it('누락·미정의 목록 쿼리 키와 형식 오류는 연결 전에 거부한다', async () => {
    for (const query of ['', '?entityId=잘못된값', `?entityId=${entityId}&extra=1`]) {
      expect((await adminFetch(`${rawUrl}${query}`)).status).toBe(400)
    }
    expect(mongoClient.connect).not.toHaveBeenCalled()
    expect(collection.find).not.toHaveBeenCalled()
  })

  it('상세 식별자 형식을 검증하고 존재하는 원본의 본문과 매개변수를 반환한다', async () => {
    expect((await adminFetch(`${rawUrl}/abcdefghijklmnopqrstuvwx`)).status).toBe(400)
    expect(mongoClient.connect).not.toHaveBeenCalled()
    const response = await adminFetch(`${rawUrl}/${objectId.toHexString().toUpperCase()}`)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      id: objectId.toHexString(),
      body: rawDocument.body,
      params: rawDocument.params,
    })
    expect(collection.findOne).toHaveBeenCalledWith({ _id: objectId })
    collection.findOne.mockResolvedValueOnce(null)
    expect((await adminFetch(`${rawUrl}/${objectId}`)).status).toBe(404)
  })

  it('Mongo 연결 실패는 원본 조회만 503으로 격리하고 URI 자격 증명 없는 경고만 기록한다', async () => {
    mongoClient.connect.mockImplementationOnce(() => {
      throw new Error(`합성 장애 ${mongoUri}`, { cause: new Error('원인 원문') })
    })
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    try {
      const response = await adminFetch(`${rawUrl}?entityId=${entityId}`)
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({
        statusCode: 503,
        error: 'Service Unavailable',
        message: '원본 응답 저장소에 연결할 수 없습니다.',
      })
      const logged = warn.mock.calls.flat().join('\n')
      expect(logged).toContain('mongodb://[REDACTED]@127.0.0.1:1')
      expect(logged).not.toMatch(LOGGED_SECRET_PATTERN)
      expect(collection.find).not.toHaveBeenCalled()
      expect((await adminFetch(previewUrl)).status).toBe(200)
    } finally {
      warn.mockRestore()
    }
  })
})

describe('GET /admin/discovery/preview', () => {
  it('저장된 채널을 계약 모양(ISO 시각·채널별 판정 시각·최근 수집 시각)으로 200 반환한다', async () => {
    const response = await adminFetch(previewUrl)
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
      humanReview: {
        status: 'approved',
        reasonCode: 'TOPIC_FIT',
        reasonText: '합성 직접 사유',
        reviewedBy: 'synthetic-admin',
        reviewedAt: '2026-12-06T00:00:00.000Z',
      },
      humanReviewCount: 3,
    })
    // 관리자 판정 기록이 없으면 미검토(null)·이력 0건
    expect(body.channels[1].humanReview).toBeNull()
    expect(body.channels[1].humanReviewCount).toBe(0)
  })

  it('REJECT 채널은 저장된 영상이 있어도 recentVideos가 빈 배열이다', async () => {
    const body = (await (await adminFetch(previewUrl)).json()) as DiscoveryPreviewResponse

    expect(body.channels.map((channel) => [channel.channelId, channel.recentVideos])).toEqual([
      ['UCpass', expect.any(Array)],
      ['UCreject', []],
    ])
  })

  it('DB 조회가 실패하면 내부 오류 내용을 노출하지 않고 500을 반환한다', async () => {
    loadPreview = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:5432 password=secret')
    }

    const response = await adminFetch(previewUrl)
    const text = await response.text()

    expect(response.status).toBe(500)
    expect(text).not.toMatch(CONNECTION_DETAIL_PATTERN)
  })
})

describe('GET /admin/discovery/channels/:channelId/reviews', () => {
  const channelId = `UC${'h'.repeat(22)}`

  function historyUrl(id = channelId): URL {
    return new URL(`/admin/discovery/channels/${id}/reviews`, previewUrl)
  }

  beforeEach(() => {
    listHumanLabels.mockReset()
  })

  it('이력을 리포지토리 순서(최신순) 그대로 상한 100으로 읽어 계약 모양·no-store로 200 반환한다', async () => {
    listHumanLabels.mockResolvedValue([
      humanLabelRow({
        id: 2,
        channelId,
        status: 'on_hold',
        reasonCode: null,
        reasonText: '합성 메모',
        createdAt: new Date('2026-12-07T00:00:00.000Z'),
      }),
      humanLabelRow({ id: 1, channelId }),
    ])
    const response = await adminFetch(historyUrl())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(listHumanLabels).toHaveBeenCalledExactlyOnceWith(channelId, 100)
    expect((await response.json()) as HumanReviewHistoryResponse).toEqual({
      channelId,
      items: [
        {
          status: 'on_hold',
          reasonCode: null,
          reasonText: '합성 메모',
          reviewedBy: 'synthetic-admin',
          reviewedAt: '2026-12-07T00:00:00.000Z',
        },
        {
          status: 'approved',
          reasonCode: 'TOPIC_FIT',
          reasonText: null,
          reviewedBy: 'synthetic-admin',
          reviewedAt: '2026-12-06T00:00:00.000Z',
        },
      ],
    })
  })

  it('이력이 없으면 200과 빈 배열, 후보가 없으면 404다', async () => {
    listHumanLabels.mockResolvedValue([])
    const empty = await adminFetch(historyUrl())
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual({ channelId, items: [] })

    listHumanLabels.mockResolvedValue(null)
    expect((await adminFetch(historyUrl())).status).toBe(404)
  })

  it('채널 식별자 형식이 틀리면 400이고 조회하지 않는다', async () => {
    expect((await adminFetch(historyUrl('bad-id'))).status).toBe(400)
    expect(listHumanLabels).not.toHaveBeenCalled()
  })
})

// 경로는 discovery 아래지만 잡 집계를 붙이는 pipeline(PipelineApprovedChannelController)이 맡는다. 집계 규칙은
// test/unit/pipeline/collection-progress.test.ts, 수집 예약 상태·수집 영상 읽기는 test/db/channel-collection.db.test.ts
describe('GET /admin/discovery/channels/approved', () => {
  const snapshot: ChannelProfile = {
    title: '승인 당시 합성 채널',
    customUrl: '@synthetic-then',
    thumbnailUrl: null,
    subscriberCount: 1200,
    hiddenSubscriberCount: false,
    videoCount: 30,
    viewCount: 45000,
    country: 'KR',
    description: '승인 당시 설명',
    lastFetchedAt: '2026-12-04T00:00:00.000Z',
  }

  const collection: ChannelCollectionStatus = {
    state: 'collected',
    reason: 'approval_schedule',
    at: '2026-12-08T00:05:30.000Z',
    retryCount: 0,
    failureCode: null,
    videoCount: 2,
  }

  beforeEach(() => {
    listApprovedChannels.mockReset()
    listVideoJobStates.mockReset()
  })

  it('리포지토리 순서(최신 승인순)대로 승인일·승인자·사본·현재 채널 정보·수집 상태·잡 집계만 계약 모양·no-store로 200 반환한다', async () => {
    listApprovedChannels.mockResolvedValue([
      {
        channelId: 'UCpass',
        approvedAt: new Date('2026-12-08T00:00:00.000Z'),
        approvedBy: 'synthetic-admin',
        snapshot,
        channel: channelRow('UCpass', 'pass'),
        collection,
        collectedVideoIds: ['Synth_vid-1', 'Synth_vid-2'],
      },
      // 사본·수집 예약 도입 전 승인 기록
      {
        channelId: 'UCreview',
        approvedAt: new Date('2026-12-07T00:00:00.000Z'),
        approvedBy: 'synthetic-admin-2',
        snapshot: null,
        channel: channelRow('UCreview', 'review'),
        collection: null,
        collectedVideoIds: [],
      },
    ])
    listVideoJobStates.mockResolvedValue(
      new Map([['Synth_vid-1', { transcribe: 'COMPLETED', summarize: 'QUEUED' }]]),
    )
    const response = await adminFetch(new URL('/admin/discovery/channels/approved', previewUrl))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    // 현재 값은 후보 행의 표시 필드만(판정·신호·재생목록·관리 시각 없음)
    function current(channelId: string): ChannelProfile {
      return {
        title: `합성 채널 ${channelId}`,
        customUrl: null,
        thumbnailUrl: null,
        subscriberCount: 5000,
        hiddenSubscriberCount: false,
        videoCount: 50,
        viewCount: null,
        country: 'KR',
        description: '합성 설명',
        lastFetchedAt: '2026-12-05T00:59:00.000Z',
      }
    }
    expect((await response.json()) as ApprovedChannelListResponse).toEqual({
      items: [
        {
          channelId: 'UCpass',
          approvedAt: '2026-12-08T00:00:00.000Z',
          approvedBy: 'synthetic-admin',
          snapshot,
          current: current('UCpass'),
          collection,
          progress: {
            collectedCount: 2,
            transcribedCount: 1,
            summarizedCount: 0,
            failedCount: 0,
            cancelledCount: 0,
          },
        },
        {
          channelId: 'UCreview',
          approvedAt: '2026-12-07T00:00:00.000Z',
          approvedBy: 'synthetic-admin-2',
          snapshot: null,
          current: current('UCreview'),
          collection: null,
          progress: {
            collectedCount: 0,
            transcribedCount: 0,
            summarizedCount: 0,
            failedCount: 0,
            cancelledCount: 0,
          },
        },
      ],
    })
    expect(listVideoJobStates).toHaveBeenCalledWith(['Synth_vid-1', 'Synth_vid-2'])
  })

  it('관리자 세션이 없으면 401이고 조회하지 않는다', async () => {
    const response = await fetch(new URL('/admin/discovery/channels/approved', previewUrl))
    expect(response.status).toBe(401)
    expect(listApprovedChannels).not.toHaveBeenCalled()
  })
})

describe('POST /admin/discovery/channels/:channelId/review', () => {
  const channelId = `UC${'p'.repeat(22)}`
  const requestKey = '11111111-1111-4111-8111-111111111111'

  function post(
    body: unknown,
    headers: Record<string, string> = { authorization: `Bearer ${sessionToken}` },
    id = channelId,
  ): Promise<Response> {
    return fetch(new URL(`/admin/discovery/channels/${id}/review`, previewUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  }

  beforeEach(() => {
    addHumanLabel.mockReset().mockImplementation(async (input) => ({
      kind: 'inserted',
      row: humanLabelRow({ ...input, id: 7 }),
    }))
  })

  // 사유 정규화의 경우별 판정은 test/unit/discovery/human-review.test.ts가 본다
  it('서버 인증의 관리자로 정규화한 판정을 저장하고 201로 기록을 돌려준다(클라이언트 신원 헤더 무시)', async () => {
    const response = await post(
      { requestKey, status: 'rejected', reasonCode: 'TOPIC_MISMATCH', reasonText: ' 합성 사유 ' },
      { authorization: `Bearer ${sessionToken}`, 'x-admin-id': 'attacker', 'x-role': 'admin' },
    )
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const saved = {
      channelId,
      requestKey,
      status: 'rejected',
      reasonCode: 'TOPIC_MISMATCH',
      reasonText: '합성 사유',
      reviewedBy: 'synthetic-admin',
    }
    expect(addHumanLabel).toHaveBeenCalledExactlyOnceWith(saved)
    expect((await response.json()) as HumanReviewResult).toEqual({
      ...saved,
      reviewedAt: '2026-12-06T00:00:00.000Z',
    })
  })

  it.each([
    ['서비스 규칙 위반(공백만 있는 사유)', { status: 'approved', reasonText: '   ' }],
    ['알 수 없는 상태', { status: 'pass', reasonCode: 'TOPIC_FIT' }],
    ['알 수 없는 사유 코드', { status: 'approved', reasonCode: 'OTHER' }],
    ['너무 긴 사유', { status: 'approved', reasonText: 'x'.repeat(1001) }],
    ['클라이언트가 보낸 관리자', { status: 'approved', reasonCode: 'TOPIC_FIT', reviewedBy: 'x' }],
  ])('%s는 400이고 저장하지 않는다', async (_name, review) => {
    const response = await post({ requestKey, ...review })
    expect(response.status).toBe(400)
    expect(addHumanLabel).not.toHaveBeenCalled()
  })

  it('requestKey가 UUID가 아니거나 없거나 채널 식별자 형식이 틀리면 400이다', async () => {
    const review = { status: 'approved', reasonCode: 'TOPIC_FIT' }
    expect((await post({ ...review, requestKey: 'not-a-uuid' })).status).toBe(400)
    expect((await post(review)).status).toBe(400)
    expect((await post({ ...review, requestKey }, undefined, 'bad-id')).status).toBe(400)
    expect(addHumanLabel).not.toHaveBeenCalled()
  })

  it('후보가 없으면 404다', async () => {
    addHumanLabel.mockResolvedValue({ kind: 'candidate_missing' })
    const response = await post({ requestKey, status: 'approved', reasonCode: 'TOPIC_FIT' })
    expect(response.status).toBe(404)
  })

  // 판정 필드별 비교는 isSameHumanReview 단위 시험이 보고, 여기서는 Service 배선만 대표 1행으로 본다
  it('같은 키의 기존 기록이 같은 채널·정규화 판정이면 그 기록을 돌려주고, 판정이나 채널이 다르면 409다', async () => {
    const existing = humanLabelRow({
      channelId,
      requestKey,
      status: 'on_hold',
      reasonCode: null,
      reasonText: '메모',
    })
    addHumanLabel.mockResolvedValue({ kind: 'existing', row: existing })

    const replay = await post({ requestKey, status: 'on_hold', reasonText: ' 메모 ' })
    expect(replay.status).toBe(201)
    expect(((await replay.json()) as HumanReviewResult).reasonText).toBe('메모')

    expect((await post({ requestKey, status: 'rejected', reasonText: '메모' })).status).toBe(409)

    const otherChannel = await post(
      { requestKey, status: 'on_hold', reasonText: '메모' },
      undefined,
      `UC${'q'.repeat(22)}`,
    )
    expect(otherChannel.status).toBe(409)
  })
})

/** 로그인으로 받은 관리자 세션을 붙여 요청한다 */
function adminFetch(url: string | URL): Promise<Response> {
  return fetch(url, { headers: { authorization: `Bearer ${sessionToken}` } })
}

function channelRow(channelId: string, decision: ChannelRow['decision']): ChannelRow {
  return {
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
  }
}

function videoRow(channelId: string, videoId: string): VideoRow {
  return {
    videoId,
    channelId,
    title: `합성 영상 ${videoId}`,
    description: '',
    publishedAt: new Date('2026-11-30T00:00:00.000Z'),
    thumbnailUrl: `https://example.invalid/${videoId}.jpg`,
    lastFetchedAt: new Date('2026-12-05T02:00:00.000Z'),
  }
}

function humanLabelRow(overrides: Partial<HumanLabelRow> = {}): HumanLabelRow {
  return {
    id: 1,
    channelId: 'UCpass',
    status: 'approved',
    reasonCode: 'TOPIC_FIT',
    reasonText: null,
    reviewedBy: 'synthetic-admin',
    requestKey: '00000000-0000-4000-8000-000000000001',
    channelSnapshot: null,
    createdAt: new Date('2026-12-06T00:00:00.000Z'),
    ...overrides,
  }
}
