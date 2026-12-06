// DiscoveryRepository DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 합성 채널만 쓴다. 매 테스트 전에 discovery 테이블을 비운다(vitest.db.config.ts에서 파일 순차 실행).
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { MongoClient } from 'mongodb'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { DbWriteError } from '../../src/common/database/db-write.js'
import { YouTubeDiscoveryClient } from '../../src/modules/discovery/client/youtube-discovery.client.js'
import {
  type ChannelInput,
  evaluateChannel,
  RULE_VERSION,
} from '../../src/modules/discovery/domain/channel-filter.js'
import {
  DiscoveryRepository,
  type EvaluatedChannel,
} from '../../src/modules/discovery/repository/discovery.repository.js'
import {
  RAW_LOG_COLLECTION,
  RAW_LOG_DB,
} from '../../src/modules/discovery/repository/youtube-raw-log.repository.js'
import {
  channelCandidates,
  channelVideos,
} from '../../src/modules/discovery/schema/discovery.schema.js'
import { type ChannelOptions, syntheticChannel } from '../fixtures/youtube/channels.js'
import { openRawLog } from '../support/raw-log.js'

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const testMongoUri = process.env.AITUBE_TEST_MONGODB_URI
if (!testMongoUri) {
  throw new Error('AITUBE_TEST_MONGODB_URI가 없습니다. DB 테스트는 npm run verify:db로 실행하세요.')
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl })
const db = drizzle(pool)
const repository = new DiscoveryRepository(db)

const T1 = new Date('2026-12-01T00:00:00.000Z')
const T2 = new Date('2026-12-02T00:00:00.000Z')
const T3 = new Date('2026-12-03T00:00:00.000Z')

const evaluated = (options: ChannelOptions, evaluatedAt = T1): EvaluatedChannel => ({
  ...evaluateChannel(syntheticChannel(options)),
  ruleVersion: RULE_VERSION,
  evaluatedAt,
})

const video = (videoId: string, day: number | null, title = `합성 ${videoId}`) => ({
  videoId,
  title,
  description: `${videoId} 설명`,
  publishedAt: day === null ? null : `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`,
  thumbnailUrl: null,
})

const selectChannel = async (channelId: string) =>
  (await db.select().from(channelCandidates).where(eq(channelCandidates.channelId, channelId)))[0]

beforeEach(async () => {
  await pool.query('TRUNCATE discovery.channel_candidates CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('발굴 리포지토리(DiscoveryRepository)', () => {
  it('채널을 두 번 upsert하면 행은 1개, 값·last_fetched_at은 갱신되고 first_seen_at은 유지된다', async () => {
    await repository.upsertChannels([evaluated({ id: 'UCa', subscriberCount: '10' })], T1)
    const first = await selectChannel('UCa')

    await repository.upsertChannels([evaluated({ id: 'UCa' }, T2)], T2)
    const rows = await db.select().from(channelCandidates)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      decision: 'pass',
      subscriberCount: 5000,
      evaluatedAt: T2,
      lastFetchedAt: T2,
      firstSeenAt: first.firstSeenAt,
    })
    expect(first).toMatchObject({ decision: 'reject', lastFetchedAt: T1 })
    expect(rows[0].updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime())
  })

  it('영상 upsert는 멱등이고, 프리뷰는 채널별 최신 10편을 게시일 내림차순으로 준다(REJECT는 빈 배열)', async () => {
    await repository.upsertChannels(
      [evaluated({ id: 'UCa' }), evaluated({ id: 'UCr', subscriberCount: '10' })],
      T1,
    )
    const elevenVideos = [...Array(11).keys()].map((n) => video(`v${n + 1}`, n + 1))
    await repository.upsertVideos('UCa', [...elevenVideos, video('vnull', null)], T1)
    await repository.upsertVideos('UCa', [video('v11', 11, '새 제목')], T2)
    await repository.upsertVideos('UCr', [video('vr1', 1)], T1)

    const preview = await repository.loadPreview()
    const byId = new Map(preview.channels.map((channel) => [channel.channelId, channel]))
    const recent = byId.get('UCa')?.recentVideos ?? []

    expect(recent.map((row) => row.videoId)).toEqual([
      'v11',
      'v10',
      'v9',
      'v8',
      'v7',
      'v6',
      'v5',
      'v4',
      'v3',
      'v2',
    ])
    expect(recent[0]).toMatchObject({ title: '새 제목', lastFetchedAt: T2 })
    expect(byId.get('UCr')?.recentVideos).toEqual([])
    expect(preview.summary).toEqual({ total: 2, pass: 1, review: 0, reject: 1 })
    // 최근 10편에서 밀려난 행도 남아 있다(v1·게시일 없는 vnull 포함 13행)
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM discovery.channel_videos')
    expect(rows[0].n).toBe(13)
  })

  it('업로드 수집 대상은 REJECT와 업로드 재생목록 없는 채널을 뺀다', async () => {
    await repository.upsertChannels(
      [
        evaluated({ id: 'UCpass' }),
        evaluated({ id: 'UCreview', description: '합성 요리 채널', title: '합성 채널' }),
        evaluated({ id: 'UCreject', subscriberCount: '10' }),
      ],
      T1,
    )
    // 판정은 pass인데 재생목록이 비어 있는 비정상 행(필터상 생길 수 없지만 쿼리 조건 확인용)
    await db
      .update(channelCandidates)
      .set({ uploadsPlaylistId: null })
      .where(eq(channelCandidates.channelId, 'UCpass'))
    await repository.upsertChannels([evaluated({ id: 'UCpass2', uploads: 'UUpass2' })], T1)

    expect(await repository.listUploadTargets()).toEqual([
      { channelId: 'UCpass2', playlistId: 'UUpass2' },
      { channelId: 'UCreview', playlistId: 'UUsynthetic0001' },
    ])
  })

  it('저장값을 다시 필터에 넣으면 같은 판정이 나온다(필터 입력 필드가 모두 컬럼에 있음)', async () => {
    const full: ChannelInput = {
      id: 'UCfull',
      snippet: {
        title: '합성 LLM 개발 채널',
        description: '합성 설명',
        customUrl: '@synthetic-full',
        publishedAt: '2020-01-02T03:04:05Z',
        country: 'KR',
        defaultLanguage: 'ko',
        thumbnails: {
          default: { url: 'https://example.invalid/d.jpg' },
          high: { url: 'https://example.invalid/h.jpg' },
        },
      },
      contentDetails: { relatedPlaylists: { uploads: 'UUfull' } },
      statistics: {
        subscriberCount: '123456',
        hiddenSubscriberCount: false,
        videoCount: '42',
        viewCount: '9876543210',
      },
    }
    const hidden = syntheticChannel({ id: 'UChidden', hiddenSubscriberCount: true })
    const originals = [full, hidden].map(evaluateChannel)
    await repository.upsertChannels(
      originals.map((evaluation) => ({
        ...evaluation,
        ruleVersion: RULE_VERSION,
        evaluatedAt: T1,
      })),
      T1,
    )

    const reevaluated = (await repository.listForReevaluation()).map(({ input }) =>
      evaluateChannel(input),
    )

    // 게시일만 timestamptz 왕복으로 밀리초 표기가 붙는다(같은 시각)
    expect(reevaluated).toEqual([
      { ...originals[0], publishedAt: '2020-01-02T03:04:05.000Z' },
      originals[1],
    ])
  })

  it('재평가는 바뀐 판정만 반영하고 last_fetched_at은 그대로 둔다', async () => {
    await repository.upsertChannels([evaluated({ id: 'UCstale' })], T1)
    // 저장된 판정이 현재 규칙과 다른 상황(예: 규칙 변경 전 판정)을 만든다
    await db
      .update(channelCandidates)
      .set({ decision: 'reject', reasons: ['NO_VIDEOS'], ruleVersion: 'v0' })
      .where(eq(channelCandidates.channelId, 'UCstale'))

    const stored = await repository.listForReevaluation()
    const result = await repository.updateEvaluations(
      stored.map(({ input, lastFetchedAt }) => ({
        channel: { ...evaluateChannel(input), ruleVersion: RULE_VERSION, evaluatedAt: T2 },
        lastFetchedAt,
      })),
    )

    expect(result).toEqual({ updatedIds: ['UCstale'], skipped: 0 })
    expect(stored.map((row) => row.decision)).toEqual(['reject'])
    expect(await selectChannel('UCstale')).toMatchObject({
      decision: 'pass',
      ruleVersion: RULE_VERSION,
      evaluatedAt: T2,
      lastFetchedAt: T1,
    })
  })

  it('재평가 도중 다시 수집된 채널은 예전 입력의 판정으로 덮지 않고 건너뛴다', async () => {
    await repository.upsertChannels([evaluated({ id: 'UCraced' })], T1)
    const stored = await repository.listForReevaluation()

    // 읽은 뒤 새 수집이 커밋됨: 구독자가 줄어 reject
    await repository.upsertChannels([evaluated({ id: 'UCraced', subscriberCount: '10' }, T2)], T2)
    const result = await repository.updateEvaluations(
      stored.map(({ input, lastFetchedAt }) => ({
        channel: { ...evaluateChannel(input), ruleVersion: RULE_VERSION, evaluatedAt: T3 },
        lastFetchedAt,
      })),
    )

    expect(result).toEqual({ updatedIds: [], skipped: 1 })
    expect(await selectChannel('UCraced')).toMatchObject({
      decision: 'reject',
      evaluatedAt: T2,
      lastFetchedAt: T2,
    })
  })

  it('더 최근 응답으로 저장된 채널·영상은 늦게 도착한 과거 응답이 덮지 않는다', async () => {
    await repository.upsertChannels([evaluated({ id: 'UCa' }, T2)], T2)
    await repository.upsertVideos('UCa', [video('v1', 1, '새 제목')], T2)

    const channelWritten = await repository.upsertChannels(
      [evaluated({ id: 'UCa', subscriberCount: '10' }, T1)],
      T1,
    )
    const videoWritten = await repository.upsertVideos('UCa', [video('v1', 1, '옛 제목')], T1)

    expect([channelWritten, videoWritten]).toEqual([0, 0])
    expect(await selectChannel('UCa')).toMatchObject({
      decision: 'pass',
      subscriberCount: 5000,
      lastFetchedAt: T2,
    })
    const [row] = await db.select().from(channelVideos).where(eq(channelVideos.videoId, 'v1'))
    expect(row).toMatchObject({ title: '새 제목', lastFetchedAt: T2 })
  })
})

describe('Postgres 쓰기 오류', () => {
  it('테이블·작업·오류 코드만 담고 SQL·저장 값·cause는 싣지 않는다', async () => {
    const error = await repository
      .upsertVideos('UCnotExisting', [video('vsecret', 1, '합성 비공개 제목')], T1)
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(DbWriteError)
    expect(error).toMatchObject({ table: 'channel_videos', operation: 'upsert', code: '23503' })
    expect((error as Error).message).toBe('Postgres channel_videos upsert 실패(코드 23503)')
    expect((error as Error).cause).toBeUndefined()
  })
})

describe('수집 시각 대응(Mongo 원본 ↔ Postgres)', () => {
  it('클라이언트가 돌려준 fetchedAt으로 upsert하면 PG last_fetched_at이 Mongo 원본 fetchedAt과 같다', async () => {
    const rawLog = await openRawLog(testMongoUri)
    const mongo = new MongoClient(testMongoUri)
    try {
      const channel = syntheticChannel({ id: 'UCsynthLink01' })
      const client = new YouTubeDiscoveryClient(
        'synthetic-link-key',
        rawLog.repository,
        async () => new Response(JSON.stringify({ items: [channel] }), { status: 200 }),
      )

      const fetched = await client.getChannels(['UCsynthLink01'])
      await repository.upsertChannels(
        fetched.data.items.map((item) => ({
          ...evaluateChannel(item),
          ruleVersion: RULE_VERSION,
          evaluatedAt: fetched.fetchedAt,
        })),
        fetched.fetchedAt,
      )

      const raw = await mongo
        .db(RAW_LOG_DB)
        .collection(RAW_LOG_COLLECTION)
        .findOne({ entityIds: 'UCsynthLink01' })
      const row = await selectChannel('UCsynthLink01')
      // 같은 Date 값(밀리초 단위)이어야 한다
      expect(row.lastFetchedAt).toEqual(raw?.fetchedAt)
      expect(row.lastFetchedAt).toEqual(fetched.fetchedAt)
    } finally {
      await rawLog.close()
      await mongo.close()
    }
  })
})

describe('사전 점검(checkReady)', () => {
  it('마이그레이션된 DB에서는 통과하고, 실패하면 SQL·접속 정보 없이 오류 코드만 담는다', async () => {
    await expect(repository.checkReady()).resolves.toBeUndefined()

    // 존재하지 않는 DB로 접속하면 3D000
    const missingDbUrl = new URL(testDatabaseUrl)
    missingDbUrl.pathname = '/aitube_missing_db'
    const missingPool = new pg.Pool({ connectionString: missingDbUrl.toString() })
    try {
      const error = await new DiscoveryRepository(drizzle(missingPool))
        .checkReady()
        .catch((caught: Error) => caught)
      expect((error as Error).message).toMatch(/^Postgres 사전 점검 실패\(코드 3D000\)/)
      expect((error as Error).message).not.toMatch(/select|aitube_verify|channel_candidates/i)
    } finally {
      await missingPool.end()
    }
  })

  it('접속은 되지만 discovery.channel_candidates가 없으면(마이그레이션 미적용) 42P01로 실패한다', async () => {
    // 같은 서버의 기본 DB postgres: 접속은 성공하고 discovery 스키마·테이블은 없다(DDL 불필요)
    const emptyDbUrl = new URL(testDatabaseUrl)
    emptyDbUrl.pathname = '/postgres'
    const emptyPool = new pg.Pool({ connectionString: emptyDbUrl.toString() })
    try {
      await expect(emptyPool.query('select 1')).resolves.toBeDefined()
      const error = await new DiscoveryRepository(drizzle(emptyPool))
        .checkReady()
        .catch((caught: Error) => caught)
      expect((error as Error).message).toMatch(/^Postgres 사전 점검 실패\(코드 42P01\)/)
      expect((error as Error).message).not.toMatch(/select|aitube_verify|channel_candidates/i)
    } finally {
      await emptyPool.end()
    }
  })
})
