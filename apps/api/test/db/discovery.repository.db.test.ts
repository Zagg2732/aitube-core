// DiscoveryRepository DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
// 합성 채널만 쓴다. 매 테스트 전에 discovery 테이블을 비운다(vitest.db.config.ts에서 파일 순차 실행).
import type { RecentVideo } from '@aitube/contracts'
import { asc, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { MongoClient } from 'mongodb'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DbWriteError } from '../../src/common/database/db-write.js'
import {
  RAW_LOG_COLLECTION,
  RAW_LOG_DB,
} from '../../src/common/youtube/youtube-raw-log.repository.js'
import { YouTubeDiscoveryClient } from '../../src/modules/discovery/client/youtube-discovery.client.js'
import {
  type ChannelInput,
  evaluateChannel,
  RULE_VERSION,
} from '../../src/modules/discovery/domain/channel-filter.js'
import { ChannelCollectionRepository } from '../../src/modules/discovery/repository/channel-collection.repository.js'
import {
  DiscoveryRepository,
  type HumanLabelInput,
  type RunSuccessSummary,
} from '../../src/modules/discovery/repository/discovery.repository.js'
import type { EvaluatedChannel } from '../../src/modules/discovery/repository/discovery-row.mapper.js'
import {
  channelCandidates,
  channelVideos,
  collectionSchedules,
  humanLabels,
  runs,
} from '../../src/modules/discovery/schema/discovery.schema.js'
import { type ChannelOptions, syntheticChannel } from '../fixtures/youtube/channels.js'
import { openRawLog } from '../support/raw-log.js'

/** 사전 점검 오류에 실리면 안 되는 SQL·접속 정보·테이블 이름 */
const SQL_OR_SECRET_PATTERN = /select|aitube_verify|channel_candidates/i
/** 실행 기록에 실리면 안 되는 합성 채널 ID */
const CHANNEL_ID_PATTERN = /UCnew|UColder|UCnewer/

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
/** 통계 없이 수집한 영상의 수집 시점 통계 */
const NO_STATS = { viewCount: null, likeCount: null, commentCount: null, fetchedAt: T2 }
const T3 = new Date('2026-12-03T00:00:00.000Z')

beforeEach(async () => {
  await pool.query('TRUNCATE discovery.channel_candidates, discovery.runs CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('발굴 리포지토리(DiscoveryRepository)', () => {
  it('영상 upsert는 멱등이고, 프리뷰는 채널별 최신 10편을 게시일 내림차순으로 준다(REJECT는 빈 배열)', async () => {
    await seedChannels(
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
    await seedChannels(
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
    await seedChannels([evaluated({ id: 'UCpass2', uploads: 'UUpass2' })], T1)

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
    await seedChannels(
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
    await seedChannels([evaluated({ id: 'UCstale' })], T1)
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
    await seedChannels([evaluated({ id: 'UCraced' })], T1)
    const stored = await repository.listForReevaluation()

    // 읽은 뒤 새 수집이 커밋됨: 구독자가 줄어 reject
    await seedChannels([evaluated({ id: 'UCraced', subscriberCount: '10' }, T2)], T2)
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

  it('더 최근 응답으로 저장된 영상은 늦게 도착한 과거 응답이 덮지 않는다(채널은 수집 실행 기록에서 본다)', async () => {
    await seedChannels([evaluated({ id: 'UCa' }, T2)], T2)
    await repository.upsertVideos('UCa', [video('v1', 1, '새 제목')], T2)

    const videoWritten = await repository.upsertVideos('UCa', [video('v1', 1, '옛 제목')], T1)

    expect(videoWritten).toBe(0)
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

  it('영상 정보 조회도 DB 연결 실패를 SQL·영상 ID·cause 없는 오류로 바꾼다', async () => {
    // 닫힌 루프백 포트: 연결 거부(ECONNREFUSED)
    const unreachable = new pg.Pool({ connectionString: 'postgres://synthetic@127.0.0.1:1/none' })
    try {
      const error = await new DiscoveryRepository(drizzle(unreachable))
        .findCollectedVideos(['Secret_vid1'])
        .catch((caught: Error) => caught)

      expect(error).toBeInstanceOf(DbWriteError)
      expect((error as Error).message).toBe(
        'Postgres channel_videos 영상 정보 조회 실패(코드 ECONNREFUSED)',
      )
      expect((error as Error).cause).toBeUndefined()
    } finally {
      await unreachable.end()
    }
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
      await seedChannels(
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
      expect((error as Error).message.startsWith('Postgres 사전 점검 실패(코드 3D000)')).toBe(true)
      expect((error as Error).message).not.toMatch(SQL_OR_SECRET_PATTERN)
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
      expect((error as Error).message.startsWith('Postgres 사전 점검 실패(코드 42P01)')).toBe(true)
      expect((error as Error).message).not.toMatch(SQL_OR_SECRET_PATTERN)
    } finally {
      await emptyPool.end()
    }
  })
})

describe('수집 실행 기록(discovery.runs)', () => {
  const QUERY = '"합성 검색어" -제외'

  it('시작 행은 started이고 종료 시각·건수·실패 정보는 모두 null(확인 전)이다', async () => {
    const runId = await repository.startRun(QUERY)

    expect(await selectRun(runId)).toMatchObject({
      query: QUERY,
      searchParams: null,
      status: 'started',
      finishedAt: null,
      searchCount: null,
      uniqueChannelCount: null,
      evaluatedCount: null,
      insertedCount: null,
      updatedCount: null,
      skippedCount: null,
      estimatedQuotaUnits: null,
      failureStage: null,
      failureCode: null,
    })
  })

  it('검색 파라미터와 토큰 사용 여부를 JSONB에 저장한다', async () => {
    const searchParams = {
      query: QUERY,
      order: 'viewCount',
      regionCode: 'CA',
      relevanceLanguage: 'fr',
      topicId: null,
      hasPageToken: true,
    } as const
    const runId = await repository.startRun(QUERY, searchParams)
    expect((await selectRun(runId)).searchParams).toEqual(searchParams)
  })

  it('후보 저장 결과를 쓰기 결과로 신규·갱신·건너뜀으로 나눠 성공 행에 기록하고, 기존 갱신 정책을 지킨다', async () => {
    await seedChannels([evaluated({ id: 'UColder', subscriberCount: '10' })], T1)
    await seedChannels([evaluated({ id: 'UCnewer' }, T3)], T3)
    const older = await selectChannel('UColder')
    const runId = await repository.startRun(QUERY)

    const counts = await repository.saveFetchResult(
      runId,
      [
        evaluated({ id: 'UCnew' }, T2),
        evaluated({ id: 'UColder' }, T2),
        evaluated({ id: 'UCnewer', subscriberCount: '10' }, T2),
      ],
      T2,
      summary(3),
    )

    expect(counts).toEqual({ inserted: 1, updated: 1, skipped: 1 })
    const run = await selectRun(runId)
    expect(run).toMatchObject({
      status: 'succeeded',
      searchCount: 4,
      uniqueChannelCount: 4,
      evaluatedCount: 3,
      insertedCount: 1,
      updatedCount: 1,
      skippedCount: 1,
      estimatedQuotaUnits: 101,
      failureStage: null,
      failureCode: null,
    })
    expect(run.finishedAt?.getTime()).toBeGreaterThanOrEqual(run.startedAt.getTime())
    // 실행 행에 채널 ID가 남지 않는다
    expect(JSON.stringify(run)).not.toMatch(CHANNEL_ID_PATTERN)
    // 갱신: 값·last_fetched_at 덮어씀, first_seen_at 유지 / 건너뜀: 더 최근 행 그대로
    expect(await selectChannel('UColder')).toMatchObject({
      decision: 'pass',
      lastFetchedAt: T2,
      firstSeenAt: older.firstSeenAt,
    })
    expect(await selectChannel('UCnewer')).toMatchObject({
      decision: 'pass',
      lastFetchedAt: T3,
    })
    expect(await selectChannel('UCnew')).toMatchObject({ lastFetchedAt: T2 })
  })

  it('빈 검색도 성공 행을 남기고 건수는 null이 아닌 확인한 0이다', async () => {
    const runId = await repository.startRun(QUERY)

    const counts = await repository.saveFetchResult(runId, [], null, {
      searchCount: 0,
      uniqueChannelCount: 0,
      evaluatedCount: 0,
      estimatedQuotaUnits: 100,
    })

    expect(counts).toEqual({ inserted: 0, updated: 0, skipped: 0 })
    expect(await selectRun(runId)).toMatchObject({
      status: 'succeeded',
      searchCount: 0,
      uniqueChannelCount: 0,
      evaluatedCount: 0,
      insertedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      estimatedQuotaUnits: 100,
    })
  })

  it('동시 실행이 같은 채널을 저장해도 신규 합계는 실제 삽입 행 수와 같다', async () => {
    // 정렬 순서상 첫 채널이 신규여야, 뒤 트랜잭션이 그 채널의 삽입에서 앞 트랜잭션을 기다린다
    await seedChannels([evaluated({ id: 'UCshared9' })], T1)
    const channels = ['UCshared3', 'UCshared1', 'UCshared9', 'UCshared2'].map((id) =>
      evaluated({ id }, T2),
    )
    const [runA, runB] = [await repository.startRun(QUERY), await repository.startRun(QUERY)]

    // 두 트랜잭션이 겹치도록, 성공 기록(runs UPDATE)을 잠금으로 막아 두고 둘 다 대기할 때까지 기다린다
    const blocker = await pool.connect()
    let settled: Promise<PromiseSettledResult<unknown>[]> | undefined
    try {
      await blocker.query('BEGIN')
      await blocker.query('LOCK TABLE discovery.runs IN SHARE MODE')
      const saveA = repository.saveFetchResult(runA, channels, T2, summary(4))
      const saveB = repository.saveFetchResult(runB, channels, T2, summary(4))
      settled = Promise.allSettled([saveA, saveB])
      // 두 저장 트랜잭션이 모두 잠금 대기 상태가 될 때까지 기다린다
      await vi.waitFor(
        async () => {
          const { rows } = await pool.query(
            'SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND pid <> pg_backend_pid()',
          )
          expect(rows[0].n).toBeGreaterThanOrEqual(2)
        },
        { timeout: 5000, interval: 10 },
      )
    } finally {
      await blocker.query('COMMIT')
      blocker.release()
    }
    const results = await settled
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled'])
    const [a, b] = await Promise.all([selectRun(runA), selectRun(runB)])

    const newRows = (await candidateCount()) - 1
    expect(newRows).toBe(3)
    expect((a.insertedCount ?? 0) + (b.insertedCount ?? 0)).toBe(newRows)
    // 기존 1개는 두 실행 모두 갱신, 상대가 넣은 신규는 갱신으로 센다
    expect([a, b].map((run) => (run.updatedCount ?? 0) + (run.insertedCount ?? 0))).toEqual([4, 4])
    expect([a.status, b.status]).toEqual(['succeeded', 'succeeded'])
  })

  it('성공 기록이 실패하면(실행 행이 started가 아님) 후보 저장도 함께 롤백된다', async () => {
    await seedChannels([evaluated({ id: 'UCkept', subscriberCount: '10' })], T1)
    const runId = await repository.startRun(QUERY)
    await repository.failRun(runId, {
      stage: 'search',
      code: 'quota_exceeded',
      searchCount: null,
      uniqueChannelCount: null,
      evaluatedCount: null,
    })

    const error = await repository
      .saveFetchResult(
        runId,
        [evaluated({ id: 'UCrolledBack' }, T2), evaluated({ id: 'UCkept' }, T2)],
        T2,
        summary(2),
      )
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(DbWriteError)
    expect(error).toMatchObject({ table: 'runs', operation: '성공 기록', code: 'P0002' })
    expect(await candidateCount()).toBe(1)
    expect(await selectChannel('UCkept')).toMatchObject({ decision: 'reject', lastFetchedAt: T1 })
    expect(await selectRun(runId)).toMatchObject({ status: 'failed', insertedCount: null })
  })

  it('후보 쓰기가 실패하면 성공 상태도 롤백되고, 실패 기록은 트랜잭션 밖에서 확인한 건수만 남긴다', async () => {
    const runId = await repository.startRun(QUERY)
    const invalid = { ...evaluated({ id: 'UCinvalid' }, T2), decision: 'bogus' as 'pass' }

    const error = await repository
      .saveFetchResult(runId, [evaluated({ id: 'UCa' }, T2), invalid], T2, summary(2))
      .catch((caught: Error) => caught)

    expect(error).toMatchObject({ table: 'runs', code: '23514' })
    expect(await candidateCount()).toBe(0)
    expect(await selectRun(runId)).toMatchObject({ status: 'started', finishedAt: null })

    await repository.failRun(runId, {
      stage: 'save',
      code: 'db_write_failed',
      searchCount: 3,
      uniqueChannelCount: 2,
      evaluatedCount: 2,
    })
    const run = await selectRun(runId)
    expect(run).toMatchObject({
      status: 'failed',
      failureStage: 'save',
      failureCode: 'db_write_failed',
      searchCount: 3,
      uniqueChannelCount: 2,
      evaluatedCount: 2,
      insertedCount: null,
      updatedCount: null,
      skippedCount: null,
      estimatedQuotaUnits: null,
    })
    expect(run.finishedAt).not.toBeNull()

    // 이미 끝난 실행은 다시 종료 처리하지 않는다
    await expect(
      repository.failRun(runId, {
        stage: 'search',
        code: 'unexpected',
        searchCount: null,
        uniqueChannelCount: null,
        evaluatedCount: null,
      }),
    ).rejects.toMatchObject({ code: 'P0002' })
  })
})

describe('관리자 판정 이력(discovery.human_labels)', () => {
  const channelId = 'UC_fake_human_review'
  let keySeq = 0

  function key(): string {
    keySeq += 1
    return `00000000-0000-4000-8000-${String(keySeq).padStart(12, '0')}`
  }

  function label(overrides: Partial<HumanLabelInput> = {}): HumanLabelInput {
    return {
      channelId,
      requestKey: key(),
      status: 'approved',
      reasonCode: 'TOPIC_FIT',
      reasonText: null,
      reviewedBy: 'synthetic-admin',
      ...overrides,
    }
  }

  async function latestOf(id: string) {
    const { channels } = await repository.loadPreview()
    return channels.find((channel) => channel.channelId === id)?.humanReview
  }

  beforeEach(async () => {
    await seedChannels([evaluated({ id: channelId })], T1)
  })

  it('영상 정보는 두 저장소의 썸네일을 읽고 겹치는 영상은 승인 채널 수집 값을 우선한다', async () => {
    const screenedThumbnail = 'https://example.test/screened.jpg'
    const collectedThumbnail = 'https://example.test/collected.jpg'
    await repository.upsertVideos(
      channelId,
      [
        { ...video('shared', 1), thumbnailUrl: screenedThumbnail },
        { ...video('screened', 1), thumbnailUrl: screenedThumbnail },
      ],
      T1,
    )
    await repository.addHumanLabel(label())
    const collections = new ChannelCollectionRepository(db)
    const collection = await collections.startCollection(channelId, 'manual', null, T2, T1)
    if (!('started' in collection)) throw new Error('합성 채널 수집을 시작하지 못했습니다')
    await collections.saveCollectedVideos(
      collection.started,
      [
        {
          videoId: 'shared',
          title: '합성 승인 수집 영상',
          description: '',
          publishedAt: T1,
          durationSeconds: 60,
          thumbnailUrl: collectedThumbnail,
          stats: NO_STATS,
        },
        {
          videoId: 'collected',
          title: '합성 썸네일 없는 영상',
          description: '',
          publishedAt: T1,
          durationSeconds: 60,
          thumbnailUrl: null,
          stats: NO_STATS,
        },
      ],
      T2,
    )

    const videos = await repository.findCollectedVideos(['shared', 'screened', 'collected'])
    expect(videos.get('shared')).toMatchObject({
      title: '합성 승인 수집 영상',
      thumbnailUrl: collectedThumbnail,
    })
    expect(videos.get('screened')).toMatchObject({ thumbnailUrl: screenedThumbnail })
    expect(videos.get('collected')).toMatchObject({ thumbnailUrl: null })
  })

  it('새 판정은 기존 행을 고치지 않고 이력에 추가되며, 프리뷰는 채널별 최신 판정 하나만 준다(없으면 null)', async () => {
    await seedChannels([evaluated({ id: 'UC_fake_unreviewed' })], T1)
    const first = await repository.addHumanLabel(label())
    const second = await repository.addHumanLabel(
      label({ status: 'on_hold', reasonCode: null, reasonText: '합성 메모' }),
    )
    expect(first.kind).toBe('inserted')
    expect(second.kind).toBe('inserted')

    const rows = await labelRows()
    expect(rows.map((row) => [row.status, row.reasonCode, row.reasonText])).toEqual([
      ['approved', 'TOPIC_FIT', null],
      ['on_hold', null, '합성 메모'],
    ])
    expect(await latestOf(channelId)).toMatchObject({ status: 'on_hold', reasonText: '합성 메모' })
    expect(await latestOf('UC_fake_unreviewed')).toBeNull()
  })

  it('같은 저장 시각이면 나중에 들어간 행(id)이 최신이다', async () => {
    const at = new Date('2026-12-06T00:00:00.000Z')
    for (const status of ['rejected', 'approved', 'on_hold'] as const) {
      await db.insert(humanLabels).values({
        ...label({ status, reasonCode: null, reasonText: status }),
        createdAt: at,
      })
    }
    expect((await latestOf(channelId))?.status).toBe('on_hold')
  })

  it('같은 requestKey 재전송과 동시 저장은 행을 1개만 만들고, 나머지는 같은 기존 행을 받는다', async () => {
    const input = label()
    const results = await Promise.all(
      Array.from({ length: 8 }, () => repository.addHumanLabel(input)),
    )
    expect(results.filter((result) => result.kind === 'inserted')).toHaveLength(1)
    const ids = new Set(results.map((result) => ('row' in result ? result.row.id : null)))
    expect(ids.size).toBe(1)

    const retry = await repository.addHumanLabel(input)
    expect(retry.kind).toBe('existing')
    expect(await labelRows()).toHaveLength(1)
  })

  it('같은 키의 다른 입력은 새 행 없이 기존 행을 돌려준다(충돌 판정은 서비스)', async () => {
    const input = label()
    await repository.addHumanLabel(input)
    const reused = await repository.addHumanLabel({
      ...input,
      status: 'rejected',
      reasonCode: 'TOPIC_MISMATCH',
    })
    expect(reused).toMatchObject({ kind: 'existing', row: { status: 'approved' } })
    expect(await labelRows()).toHaveLength(1)
  })

  it('알 수 없는 후보는 candidate_missing이고 행을 남기지 않는다', async () => {
    expect(await repository.addHumanLabel(label({ channelId: 'UC_fake_missing' }))).toEqual({
      kind: 'candidate_missing',
    })
    expect(await labelRows()).toHaveLength(0)
  })

  it('DB 제약이 빈 사유·공백 사유·상태와 맞지 않는 사유·알 수 없는 값·requestKey 중복을 거절한다', async () => {
    function insert(values: Partial<typeof humanLabels.$inferInsert>) {
      return db.insert(humanLabels).values({ ...label(), ...values })
    }
    const invalid = [
      { reasonCode: null, reasonText: null },
      { reasonCode: null, reasonText: '   ' },
      { status: 'approved', reasonCode: 'TOPIC_MISMATCH' },
      { status: 'on_hold', reasonCode: 'TOPIC_FIT' },
      { status: 'pass' },
      { reasonCode: 'OTHER' },
      { status: 'reset', reasonCode: 'TOPIC_FIT' },
      // 승인 당시 사본은 승인 기록에만 있다
      {
        status: 'on_hold',
        reasonCode: 'NEEDS_MORE_CHECK',
        channelSnapshot: { title: '합성' },
      },
    ] as Partial<typeof humanLabels.$inferInsert>[]
    for (const values of invalid) {
      await expect(insert(values)).rejects.toMatchObject({ cause: { code: '23514' } })
    }
    const requestKey = key()
    await insert({ requestKey })
    await expect(insert({ requestKey })).rejects.toMatchObject({ cause: { code: '23505' } })
    expect(await labelRows()).toHaveLength(1)
  })

  it('이력은 최신순(같은 시각이면 나중 행 먼저)이고 상한을 넘으면 최신 limit건만, 후보가 없으면 null·이력이 없으면 빈 배열이다', async () => {
    await seedChannels([evaluated({ id: 'UC_fake_no_labels' })], T1)
    const same = new Date('2026-12-06T00:00:00.000Z')
    const values = [
      { status: 'approved', reasonText: 'a', createdAt: new Date('2026-12-05T00:00:00.000Z') },
      { status: 'rejected', reasonText: 'b', createdAt: same },
      { status: 'on_hold', reasonText: 'c', createdAt: same },
      { status: 'approved', reasonText: 'd', createdAt: new Date('2026-12-07T00:00:00.000Z') },
    ] as const
    for (const value of values) {
      await db.insert(humanLabels).values({ ...label({ reasonCode: null }), ...value })
    }

    const all = await repository.listHumanLabels(channelId, 100)
    expect(all?.map((row) => row.reasonText)).toEqual(['d', 'c', 'b', 'a'])
    expect((await repository.listHumanLabels(channelId, 2))?.map((row) => row.reasonText)).toEqual([
      'd',
      'c',
    ])
    expect(await repository.listHumanLabels('UC_fake_no_labels', 100)).toEqual([])
    expect(await repository.listHumanLabels('UC_fake_missing', 100)).toBeNull()
  })

  it('업로드 수집 대상은 최신 관리자 판정이 승인·거절인 채널을 빼고, 미검토·보류만 남긴다(1차 reject·재생목록 없음 제외 유지)', async () => {
    const ids = [
      'UC_t_unreviewed',
      'UC_t_hold',
      'UC_t_approved',
      'UC_t_rejected',
      'UC_t_approved_then_hold',
      'UC_t_hold_then_rejected',
      'UC_t_same_time',
      'UC_t_no_playlist',
    ]
    await seedChannels(
      [
        ...ids.map((id) => evaluated({ id, uploads: `UU${id.slice(2)}` })),
        // 1차 reject는 관리자가 보류로 판정해도 대상이 아니다
        evaluated({ id: 'UC_t_first_reject', subscriberCount: '10', uploads: 'UU_t_first_reject' }),
      ],
      T1,
    )
    await db
      .update(channelCandidates)
      .set({ uploadsPlaylistId: null })
      .where(eq(channelCandidates.channelId, 'UC_t_no_playlist'))

    function day(n: number) {
      return new Date(`2026-12-0${n}T00:00:00.000Z`)
    }
    const history: [string, 'approved' | 'on_hold' | 'rejected', Date][] = [
      ['UC_t_hold', 'on_hold', day(1)],
      ['UC_t_approved', 'approved', day(1)],
      ['UC_t_rejected', 'rejected', day(1)],
      // 판정이 바뀐 이력: 최신 기준(승인→보류는 다시 대상, 보류→거절은 제외)
      ['UC_t_approved_then_hold', 'approved', day(1)],
      ['UC_t_approved_then_hold', 'on_hold', day(2)],
      ['UC_t_hold_then_rejected', 'on_hold', day(1)],
      ['UC_t_hold_then_rejected', 'rejected', day(2)],
      // 같은 시각이면 나중에 들어간 행(id)이 최신: 승인 다음 보류 → 대상
      ['UC_t_same_time', 'approved', day(3)],
      ['UC_t_same_time', 'on_hold', day(3)],
      ['UC_t_no_playlist', 'on_hold', day(1)],
      ['UC_t_first_reject', 'on_hold', day(1)],
    ]
    for (const [id, status, createdAt] of history) {
      await db.insert(humanLabels).values({
        ...label({ channelId: id, status, reasonCode: null, reasonText: `합성 ${status}` }),
        createdAt,
      })
    }

    expect((await repository.listUploadTargets()).map((target) => target.channelId)).toEqual([
      channelId, // beforeEach 채널(미검토)
      'UC_t_approved_then_hold',
      'UC_t_hold',
      'UC_t_same_time',
      'UC_t_unreviewed',
    ])
    expect(
      (await repository.listUploadTargets()).find((t) => t.channelId === 'UC_t_hold')?.playlistId,
    ).toBe('UU_t_hold')
    await repository.upsertVideos('UC_t_hold', [video('v_existing', 1)], T1)
    expect((await repository.listUploadTargets(true)).map((target) => target.channelId)).toEqual([
      channelId,
      'UC_t_approved_then_hold',
      'UC_t_same_time',
      'UC_t_unreviewed',
    ])
    expect((await repository.listUploadTargets()).map((target) => target.channelId)).toContain(
      'UC_t_hold',
    )
  })

  it('프리뷰 쿼리 수는 채널·이력 수와 무관하다(이력 건수 집계가 채널별 N+1이 아님)', async () => {
    let queries = 0
    const counted = new DiscoveryRepository(
      drizzle(pool, {
        logger: {
          logQuery: () => {
            queries += 1
          },
        },
      }),
    )
    async function countPreviewQueries() {
      queries = 0
      await counted.loadPreview()
      return queries
    }

    // 채널 1개(beforeEach), 이력 1건
    await repository.addHumanLabel(label())
    const single = await countPreviewQueries()

    // 여러 채널: 이력 여러 건·없음 섞기
    await seedChannels(
      ['UC_fake_q1', 'UC_fake_q2', 'UC_fake_q3', 'UC_fake_q4'].map((id) => evaluated({ id })),
      T1,
    )
    for (const id of ['UC_fake_q1', 'UC_fake_q1', 'UC_fake_q3']) {
      await repository.addHumanLabel(label({ channelId: id }))
    }
    const many = await countPreviewQueries()

    expect(single).toBeGreaterThan(0)
    expect(many).toBe(single)
  })

  it('1차 거절 채널을 동시에 직접 추가해도 승인 목록과 수집 예약에는 한 번만 나타난다', async () => {
    const channel = evaluated({ id: channelId, subscriberCount: '10' }, T2)
    const { requestKey, reviewedBy } = label()
    const input = {
      status: 'approved',
      reasonCode: null,
      reasonText: '관리자 직접 추가',
      requestKey,
      reviewedBy,
    } as const
    const outcomes = await Promise.all([
      repository.saveManualApproval(channel, input, false),
      repository.saveManualApproval(channel, { ...input, requestKey: label().requestKey }, false),
    ])
    expect(outcomes.sort()).toEqual(['already_approved', 'approved'])
    expect(await labelRows()).toHaveLength(1)
    expect(await repository.listApprovedChannels()).toEqual([
      expect.objectContaining({
        channelId,
        channel: expect.objectContaining({ decision: 'reject' }),
        snapshot: expect.objectContaining({ title: channel.title }),
        collection: expect.objectContaining({ state: 'scheduled', reason: 'approval_schedule' }),
      }),
    ])
    expect(await db.select().from(collectionSchedules)).toHaveLength(1)
  })

  it.each([
    ['rejected', 'TOPIC_MISMATCH'],
    ['approved', 'TOPIC_FIT'],
  ] as const)(
    '다른 채널의 최신 판정이 %s여도 이력이 없는 채널의 직접 추가를 승인으로 저장한다',
    async (status, reasonCode) => {
      await repository.addHumanLabel(label({ status, reasonCode }))
      const channel = evaluated({ id: 'UC_fake_manual_new' }, T2)
      const { requestKey, reviewedBy } = label()
      const input = {
        status: 'approved',
        reasonCode: null,
        reasonText: '관리자 직접 추가',
        requestKey,
        reviewedBy,
      } as const

      expect(await repository.saveManualApproval(channel, input, false)).toBe('approved')
      expect(await repository.listHumanLabels(channel.channelId, 2)).toMatchObject([
        { status: 'approved', requestKey },
      ])
    },
  )

  it('이전 거절을 확인하기 전에는 후보만 갱신하고 확인 뒤에 승인 이력을 추가한다', async () => {
    await repository.addHumanLabel(label({ status: 'rejected', reasonCode: 'TOPIC_MISMATCH' }))
    const title = '갱신된 합성 채널'
    const channel = evaluated({ id: channelId, title }, T2)
    const { requestKey, reviewedBy } = label()
    const input = {
      status: 'approved',
      reasonCode: null,
      reasonText: '관리자 직접 추가',
      requestKey,
      reviewedBy,
    } as const

    expect(await repository.saveManualApproval(channel, input, false)).toBe('previously_rejected')
    expect(await selectChannel(channelId)).toMatchObject({ title, lastFetchedAt: T2 })
    expect((await labelRows()).map((row) => row.status)).toEqual(['rejected'])
    expect(await repository.saveManualApproval(channel, input, true)).toBe('approved')
    expect((await labelRows()).map((row) => row.status)).toEqual(['rejected', 'approved'])
  })

  it('프리뷰의 이력 건수는 채널별로 정확하고 이력이 없는 채널은 0이다', async () => {
    await seedChannels([evaluated({ id: 'UC_fake_two' }), evaluated({ id: 'UC_fake_zero' })], T1)
    for (let i = 0; i < 3; i += 1) await repository.addHumanLabel(label())
    for (let i = 0; i < 2; i += 1)
      await repository.addHumanLabel(label({ channelId: 'UC_fake_two' }))

    const counts = Object.fromEntries(
      (await repository.loadPreview()).channels.map((c) => [c.channelId, c.humanReviewCount]),
    )
    expect(counts).toEqual({ [channelId]: 3, UC_fake_two: 2, UC_fake_zero: 0 })
  })

  it('승인은 그 시점 채널 정보를 사본으로 남기고 이후 재수집에도 바뀌지 않으며, 승인 외 판정은 사본이 없다', async () => {
    const approved = await repository.addHumanLabel(label())
    await repository.addHumanLabel(label({ status: 'on_hold', reasonCode: 'NEEDS_MORE_CHECK' }))
    const approvedAgain = await repository.addHumanLabel(label())
    // 승인 뒤 재수집으로 후보 행이 바뀐다
    await seedChannels(
      [evaluated({ id: channelId, title: '바뀐 합성 채널', subscriberCount: '17000' }, T2)],
      T2,
    )

    const then = {
      title: '합성 AI 개발 채널',
      customUrl: null,
      thumbnailUrl: null,
      subscriberCount: 15_000,
      hiddenSubscriberCount: false,
      videoCount: 50,
      viewCount: null,
      country: 'KR',
      description: '생성형 AI와 코딩 자동화를 다루는 합성 채널입니다.',
      lastFetchedAt: T1.toISOString(),
    }
    expect('row' in approved && approved.row.channelSnapshot).toEqual(then)
    const rows = await labelRows()
    expect(rows.map((row) => [row.status, row.channelSnapshot])).toEqual([
      ['approved', then],
      ['on_hold', null],
      ['approved', then],
    ])
    expect('row' in approvedAgain && approvedAgain.row.id).toBe(rows[2].id)
    const [listed] = await repository.listApprovedChannels()
    expect(listed.snapshot).toEqual(then)
    expect(listed.channel).toMatchObject({ title: '바뀐 합성 채널', subscriberCount: 17_000 })
  })

  it('심사 초기화가 최신이면 판정 없는 채널처럼 대기 목록(프리뷰 현재 판정 null·업로드 대상)에 다시 나오고 승인 목록에서 빠지며, 이력에는 모두 남는다', async () => {
    await repository.addHumanLabel(label())
    expect((await repository.listApprovedChannels()).map((row) => row.channelId)).toEqual([
      channelId,
    ])
    expect(await latestOf(channelId)).toMatchObject({ status: 'approved' })
    expect((await repository.listUploadTargets()).map((t) => t.channelId)).toEqual([])

    await repository.addHumanLabel(
      label({ status: 'reset', reasonCode: 'NEEDS_RE_REVIEW', reasonText: '합성 재심사' }),
    )
    expect(await latestOf(channelId)).toBeNull()
    expect((await repository.listUploadTargets()).map((t) => t.channelId)).toEqual([channelId])
    expect(await repository.listApprovedChannels()).toEqual([])
    expect(
      (await repository.listHumanLabels(channelId, 100))?.map((row) => [
        row.status,
        row.reasonText,
      ]),
    ).toEqual([
      ['reset', '합성 재심사'],
      ['approved', null],
    ])
    const { channels } = await repository.loadPreview()
    expect(channels.find((channel) => channel.channelId === channelId)?.humanReviewCount).toBe(2)
  })

  it('승인 목록은 현재 판정이 승인인 채널만 최신 승인순으로 주고, 승인 → 보류 → 재승인이면 승인일은 마지막 승인이다', async () => {
    await seedChannels(
      ['UC_a_older', 'UC_a_rejected'].map((id) => evaluated({ id })),
      T1,
    )
    function at(day: number) {
      return new Date(`2026-12-1${day}T00:00:00.000Z`)
    }
    const history: [string, 'approved' | 'on_hold' | 'rejected', Date][] = [
      [channelId, 'approved', at(1)],
      [channelId, 'on_hold', at(2)],
      ['UC_a_older', 'approved', at(3)],
      [channelId, 'approved', at(4)],
      ['UC_a_rejected', 'approved', at(1)],
      ['UC_a_rejected', 'rejected', at(5)],
    ]
    for (const [id, status, createdAt] of history) {
      await db.insert(humanLabels).values({
        ...label({ channelId: id, status, reasonCode: null, reasonText: `합성 ${status}` }),
        reviewedBy: `admin-${id}-${createdAt.getUTCDate()}`,
        createdAt,
      })
    }

    const listed = await repository.listApprovedChannels()
    expect(listed.map((row) => [row.channelId, row.approvedAt, row.approvedBy])).toEqual([
      [channelId, at(4), `admin-${channelId}-14`],
      ['UC_a_older', at(3), 'admin-UC_a_older-13'],
    ])
    expect(listed[0].channel.channelId).toBe(channelId)
    expect(await repository.listApprovedChannelIds()).toEqual([channelId, 'UC_a_older'].sort())
    expect(await repository.listHumanLabels(channelId, 100)).toHaveLength(3)
  })

  it('후보 재수집·재평가는 관리자 판정을 바꾸지 않는다', async () => {
    await repository.addHumanLabel(label({ status: 'rejected', reasonCode: 'TOPIC_MISMATCH' }))
    await seedChannels([evaluated({ id: channelId, subscriberCount: '99' }, T2)], T2)
    expect((await selectChannel(channelId))?.decision).toBe('reject')
    const stored = await repository.listForReevaluation()
    await repository.updateEvaluations(
      stored.map(({ input, lastFetchedAt }) => ({
        channel: { ...evaluateChannel(input), ruleVersion: RULE_VERSION, evaluatedAt: T3 },
        lastFetchedAt,
      })),
    )
    expect(await labelRows()).toHaveLength(1)
    expect(await latestOf(channelId)).toMatchObject({
      status: 'rejected',
      reasonCode: 'TOPIC_MISMATCH',
    })
  })
})

function evaluated(options: ChannelOptions, evaluatedAt = T1): EvaluatedChannel {
  return { ...evaluateChannel(syntheticChannel(options)), ruleVersion: RULE_VERSION, evaluatedAt }
}

function video(videoId: string, day: number | null, title = `합성 ${videoId}`): RecentVideo {
  return {
    videoId,
    title,
    description: `${videoId} 설명`,
    publishedAt: day === null ? null : `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`,
    thumbnailUrl: null,
  }
}

function summary(evaluatedCount: number): RunSuccessSummary {
  return {
    searchCount: evaluatedCount + 1,
    uniqueChannelCount: evaluatedCount + 1,
    evaluatedCount,
    estimatedQuotaUnits: 101,
  }
}

/** 실행 시작 + 성공 기록으로 후보를 쓰고(수집 명령과 같은 경로) 실제로 쓴 행 수를 돌려준다 */
async function seedChannels(channels: EvaluatedChannel[], fetchedAt: Date): Promise<number> {
  const runId = await repository.startRun('합성 시드')
  const counts = await repository.saveFetchResult(
    runId,
    channels,
    fetchedAt,
    summary(channels.length),
  )
  return counts.inserted + counts.updated
}

async function selectChannel(channelId: string) {
  const rows = await db
    .select()
    .from(channelCandidates)
    .where(eq(channelCandidates.channelId, channelId))
  return rows[0]
}

async function selectRun(id: string) {
  return (await db.select().from(runs).where(eq(runs.id, id)))[0]
}

async function candidateCount(): Promise<number> {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM discovery.channel_candidates')
  return rows[0].n
}

function labelRows() {
  return db.select().from(humanLabels).orderBy(asc(humanLabels.id))
}
