// 실제 AppModule 배선에서 리포지토리만 가짜로 바꿔(overrideProvider) GET /admin/discovery/preview의 응답 모양을 확인한다.
// 관리자 API라 합성 관리자 자격증명으로 실제 로그인해 받은 세션 토큰을 보낸다(인증 자체는 admin-auth.http.test.ts).
// 실제 PG는 test/db.
import type {
  DiscoveryPreviewResponse,
  HumanReviewHistoryResponse,
  HumanReviewResult,
} from '@aitube/contracts'
import { type INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ObjectId } from 'mongodb'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { MONGO_CLIENT, MONGO_URI } from '../../src/common/mongo/mongo.module.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import {
  type ChannelRow,
  type DiscoveryPreviewData,
  DiscoveryRepository,
  type HumanLabelInput,
  type HumanLabelRow,
  type HumanLabelSaveResult,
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

const humanLabelRow = (overrides: Partial<HumanLabelRow> = {}): HumanLabelRow => ({
  id: 1,
  channelId: 'UCpass',
  status: 'approved',
  reasonCode: 'TOPIC_FIT',
  reasonText: null,
  reviewedBy: 'synthetic-admin',
  requestKey: '00000000-0000-4000-8000-000000000001',
  createdAt: new Date('2026-12-06T00:00:00.000Z'),
  ...overrides,
})

let loadPreview: () => Promise<DiscoveryPreviewData>
const addHumanLabel = vi.fn<(input: HumanLabelInput) => Promise<HumanLabelSaveResult>>()
const listHumanLabels =
  vi.fn<(channelId: string, limit: number) => Promise<HumanLabelRow[] | null>>()
const fakeRepository = { loadPreview: () => loadPreview(), addHumanLabel, listHumanLabels }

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
const collection = { find: vi.fn(), findOne: vi.fn(), createIndex: vi.fn(), listIndexes: vi.fn() }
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

/** 로그인으로 받은 관리자 세션을 붙여 요청한다 */
const adminFetch = (url: string | URL) =>
  fetch(url, { headers: { authorization: `Bearer ${sessionToken}` } })

beforeAll(async () => {
  vi.stubEnv('ADMIN_USERNAME', 'synthetic-admin')
  vi.stubEnv('ADMIN_PASSWORD', 'synthetic-password-0001')
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DiscoveryRepository)
    .useValue(fakeRepository)
    .overrideProvider(MONGO_CLIENT)
    .useValue(mongoClient)
    .overrideProvider(MONGO_URI)
    .useValue(mongoUri)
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
        humanReview: humanLabelRow({ reasonText: '합성 직접 사유' }),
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

  it('누락·중복·미정의 목록 쿼리 키와 형식 오류는 연결 전에 거부한다', async () => {
    for (const query of [
      '',
      '?entityId=잘못된값',
      `?entityId=${entityId}&entityId=${entityId}`,
      `?entityId=${entityId}&extra=1`,
      `?entityId=${entityId}%0A`,
    ]) {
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

  it.each([
    ['연결', mongoClient.connect, () => `${rawUrl}?entityId=${entityId}`],
    ['연결 후 목록 조회', collection.find, () => `${rawUrl}?entityId=${entityId}`],
    ['연결 후 상세 조회', collection.findOne, () => `${rawUrl}/${objectId}`],
  ] as const)(
    '%s 실패는 원본 조회만 503으로 격리하고 정제된 경고만 기록한다',
    async (phase, operation, url) => {
      operation.mockImplementationOnce(() => {
        throw new Error(`합성 장애 ${mongoUri}`, { cause: new Error('원인 원문') })
      })
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      try {
        const response = await adminFetch(url())
        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({
          statusCode: 503,
          error: 'Service Unavailable',
          message: '원본 응답 저장소에 연결할 수 없습니다.',
        })
        expect(warn.mock.calls).toEqual([
          ['원본 응답 조회 실패: 합성 장애 mongodb://[REDACTED]@127.0.0.1:1'],
        ])
        expect(mongoClient.connect).toHaveBeenCalledTimes(1)
        if (phase === '연결') expect(collection.find).not.toHaveBeenCalled()
        else expect(operation).toHaveBeenCalledTimes(1)
        expect((await fetch(new URL('/health', rawUrl))).status).toBe(200)
        expect((await adminFetch(previewUrl)).status).toBe(200)
        expect(mongoClient.connect).toHaveBeenCalledTimes(1)
      } finally {
        warn.mockRestore()
      }
    },
  )
})

afterAll(async () => {
  await app?.close()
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

  it('저장된 채널이 없으면 빈 목록과 0 집계를 반환한다', async () => {
    loadPreview = async () => ({
      summary: { total: 0, pass: 0, review: 0, reject: 0 },
      channels: [],
    })

    expect(await (await adminFetch(previewUrl)).json()).toEqual({
      summary: { total: 0, pass: 0, review: 0, reject: 0 },
      channels: [],
    })
  })

  it('DB 조회가 실패하면 내부 오류 내용을 노출하지 않고 500을 반환한다', async () => {
    loadPreview = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:5432 password=secret')
    }

    const response = await adminFetch(previewUrl)
    const text = await response.text()

    expect(response.status).toBe(500)
    expect(text).not.toMatch(/ECONNREFUSED|5432|secret/)
  })
})

describe('GET /admin/discovery/channels/:channelId/reviews', () => {
  const channelId = `UC${'h'.repeat(22)}`
  const historyUrl = (id = channelId) =>
    new URL(`/admin/discovery/channels/${id}/reviews`, previewUrl)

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

  it('채널 식별자 형식이 틀리면 400, 세션이 없으면 401이고 둘 다 조회하지 않는다', async () => {
    expect((await adminFetch(historyUrl('bad-id'))).status).toBe(400)
    const unauthorized = await fetch(historyUrl())
    expect(unauthorized.status).toBe(401)
    expect(unauthorized.headers.get('www-authenticate')).toBe('Bearer')
    expect(listHumanLabels).not.toHaveBeenCalled()
  })
})

describe('POST /admin/discovery/channels/:channelId/review', () => {
  const channelId = `UC${'p'.repeat(22)}`
  const requestKey = '11111111-1111-4111-8111-111111111111'
  const reviewUrl = (id = channelId) =>
    new URL(`/admin/discovery/channels/${id}/review`, previewUrl)
  const post = (
    body: unknown,
    headers: Record<string, string> = { authorization: `Bearer ${sessionToken}` },
    id = channelId,
  ) =>
    fetch(reviewUrl(id), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })

  beforeEach(() => {
    addHumanLabel.mockReset().mockImplementation(async (input) => ({
      kind: 'inserted',
      row: humanLabelRow({ ...input, id: 7 }),
    }))
  })

  it.each([
    ['승인 + 선택 사유', { status: 'approved', reasonCode: 'TOPIC_FIT' }, 'TOPIC_FIT', null],
    [
      '보류 + 직접 작성',
      { status: 'on_hold', reasonText: '  합성 확인 메모  ' },
      null,
      '합성 확인 메모',
    ],
    [
      '거절 + 둘 다',
      { status: 'rejected', reasonCode: 'TOPIC_MISMATCH', reasonText: '합성 사유' },
      'TOPIC_MISMATCH',
      '합성 사유',
    ],
  ])(
    '%s: 서버 인증의 관리자로 저장하고 201로 기록을 돌려준다(클라이언트 신원 헤더 무시)',
    async (_name, review, reasonCode, reasonText) => {
      const response = await post(
        { requestKey, ...review },
        { authorization: `Bearer ${sessionToken}`, 'x-admin-id': 'attacker', 'x-role': 'admin' },
      )
      expect(response.status).toBe(201)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(addHumanLabel).toHaveBeenCalledExactlyOnceWith({
        channelId,
        requestKey,
        status: review.status,
        reasonCode,
        reasonText,
        reviewedBy: 'synthetic-admin',
      })
      expect((await response.json()) as HumanReviewResult).toEqual({
        channelId,
        requestKey,
        status: review.status,
        reasonCode,
        reasonText,
        reviewedBy: 'synthetic-admin',
        reviewedAt: '2026-12-06T00:00:00.000Z',
      })
    },
  )

  it('세션이 없거나 틀리면 검증·저장 전에 401이다', async () => {
    for (const headers of [{}, { authorization: 'Bearer wrong-token-000000000000' }] as Record<
      string,
      string
    >[]) {
      const response = await post(
        { requestKey, status: 'approved', reasonCode: 'TOPIC_FIT' },
        headers,
      )
      expect(response.status).toBe(401)
    }
    expect((await post({}, {})).status).toBe(401)
    expect(addHumanLabel).not.toHaveBeenCalled()
  })

  it.each([
    ['공백만 있는 사유', { status: 'approved', reasonText: '   ' }],
    ['사유 누락', { status: 'approved' }],
    ['사유 둘 다 null', { status: 'on_hold', reasonCode: null, reasonText: null }],
    ['상태와 맞지 않는 사유', { status: 'approved', reasonCode: 'TOPIC_MISMATCH' }],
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

  it('같은 키의 기존 기록이 같은 채널·정규화 판정이면 그 기록을 돌려주고, 다르면 409다', async () => {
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

    for (const [body, id] of [
      [{ status: 'on_hold', reasonText: '다른 메모' }, channelId],
      [{ status: 'on_hold', reasonCode: 'NEEDS_MORE_CHECK', reasonText: '메모' }, channelId],
      [{ status: 'rejected', reasonText: '메모' }, channelId],
      [{ status: 'on_hold', reasonText: '메모' }, `UC${'q'.repeat(22)}`],
    ] as const) {
      expect((await post({ requestKey, ...body }, undefined, id)).status).toBe(409)
    }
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
