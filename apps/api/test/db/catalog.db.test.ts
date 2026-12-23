// 공개 카탈로그 영상 피드·상세 DB 통합 테스트(현재 승인 채널의 요약 있는 영상만·최신순·쪽 경계와 nextCursor 이어 받기·최신 세대·
// 관리자와 같은 대표 잡·영상 정보). npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다. 실제 AppModule을 실제 PG에
// 붙여 CatalogService를 부른다(무인증·400 배선은 test/http). 관리자 판정은 DiscoveryService로 저장한다. 잡·리비전·영상 행은 세대·시각을
// 정해 두려고 SQL로 넣는다(모두 정상 흐름으로 생기는 상태다: 재전사 뒤 요약 2세대, 요약 모델 변경 뒤 새 요약 잡, 1세대 반복이라 요약 잡이
// 없는 전사, 수동 제출 영상). 합성 영상 ID·워커·채널·요약만 쓴다.
import { randomUUID } from 'node:crypto'
import { type ClassificationCategory, classifyJobKey } from '@aitube/job-contracts'
import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { YouTubeRawLogRepository } from '../../src/common/youtube/youtube-raw-log.repository.js'
import { CatalogStatsSchedulerModule } from '../../src/modules/catalog/catalog.module.js'
import {
  CatalogCategoryService,
  CatalogService,
  CatalogStatsSchedulerService,
} from '../../src/modules/catalog/catalog.service.js'
import {
  VIDEO_STATS_CLIENT_FACTORY,
  type YouTubeVideoStatsClient,
} from '../../src/modules/catalog/client/youtube-video-stats.client.js'
import { PUBLIC_VIDEO_PAGE_SIZE } from '../../src/modules/catalog/domain/public-video.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import { PipelineService } from '../../src/modules/pipeline/pipeline.service.js'

interface CollectedVideoInput {
  videoId: string
  publishedAt?: Date
  stats?: { viewCount: number; likeCount: number | null } | null
}

const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 4 })

const t0 = Date.parse('2026-12-10T00:00:00.000Z')
const MINUTE = 60_000
const oldModel = 'gemma4:12b'
const newModel = 'qwen3:14b'
const channelId = 'UCpublic_synthetic_00001'
const otherChannelId = 'UCpublic_synthetic_00002'
const reasonCodes = {
  approved: 'TOPIC_FIT',
  on_hold: 'NEEDS_MORE_CHECK',
  rejected: 'TOPIC_MISMATCH',
  reset: 'NEEDS_RE_REVIEW',
} as const

type ReviewStatus = keyof typeof reasonCodes
const repetition = { startSec: 1, endSec: 6, firstSegmentIndex: 1, repeats: 5 }

const fetchVideoStats = vi.fn<YouTubeVideoStatsClient['fetchVideoStats']>()
let schedulerModule: TestingModule
let statsScheduler: CatalogStatsSchedulerService
let app: INestApplication
let service: CatalogService
let categoryService: CatalogCategoryService
let pipelineService: PipelineService
let discoveryService: DiscoveryService

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', testDatabaseUrl)
  vi.stubEnv('YOUTUBE_API_KEY', 'synthetic-video-stats-key')
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication({ logger: false })
    schedulerModule = await Test.createTestingModule({
      imports: [AppModule, CatalogStatsSchedulerModule],
    })
      .overrideProvider(YouTubeRawLogRepository)
      .useValue({ ensureIndexes: async () => {} })
      .overrideProvider(VIDEO_STATS_CLIENT_FACTORY)
      .useValue(() => ({ fetchVideoStats }))
      .compile()
    statsScheduler = schedulerModule.get(CatalogStatsSchedulerService)
  } finally {
    vi.unstubAllEnvs()
  }
  await app.init()
  service = app.get(CatalogService)
  categoryService = app.get(CatalogCategoryService)
  pipelineService = app.get(PipelineService)
  discoveryService = app.get(DiscoveryService)
})

beforeEach(async () => {
  await pool.query(
    'TRUNCATE catalog.category_decisions, catalog.featured_videos, catalog.video_stats, catalog.video_stats_history',
  )
  await pool.query(
    'UPDATE catalog.video_stats_schedule SET last_succeeded_at = NULL, last_failed_at = NULL',
  )
  fetchVideoStats.mockReset()
  await pool.query('TRUNCATE pipeline.dispatch_outbox, pipeline.jobs, pipeline.workers CASCADE')
  await pool.query('TRUNCATE discovery.channel_candidates CASCADE')
  await pool.query(
    "INSERT INTO pipeline.workers (worker_id, token_hash) VALUES ('worker-public', $1)",
    ['d'.repeat(64)],
  )
  await insertChannel(channelId, '합성 채널')
  await insertChannel(otherChannelId, '합성 다른 채널')
  await review(channelId, 'approved')
})

afterAll(async () => {
  await schedulerModule?.close()
  await app?.close()
  await pool.end()
})

describe('관리자 영상 분류', () => {
  it('모델과 같은 결정도 저장하고, 새 관리자 결정이 최종 분류를 바꾼다', async () => {
    const videoId = 'Cat_vid-001'
    await insertSummarizedVideo(videoId, oldModel, [at(1)], undefined, { channel: otherChannelId })
    const classificationRevisionId = await insertClassificationRevision(videoId, 'DEV')

    await categoryService.updateVideoCategory(videoId, { category: 'DEV' })
    const updated = await categoryService.updateVideoCategory(videoId, { category: 'WORK' })

    expect(updated).toEqual({
      videoId,
      title: '합성 영상 제목',
      channelTitle: '합성 다른 채널',
      category: 'WORK',
      source: 'admin',
      modelClassification: {
        category: 'DEV',
        runnerUp: 'NEWS',
        reason: '합성 분류 이유',
        model: oldModel,
        promptVersion: 'synthetic-v1',
        createdAt: at(5).toISOString(),
      },
      decidedAt: expect.any(String),
    })
    expect(await categoryService.getCategoryList('WORK')).toEqual({
      items: [updated],
      nextCursor: null,
    })
    expect(await categoryService.getCategoryList('DEV')).toEqual({ items: [], nextCursor: null })
    const { rows } = await pool.query(
      `SELECT category, classification_revision_id::int AS "classificationRevisionId"
       FROM catalog.category_decisions WHERE video_id = $1 ORDER BY id`,
      [videoId],
    )
    expect(rows).toEqual([
      { category: 'DEV', classificationRevisionId },
      { category: 'WORK', classificationRevisionId },
    ])
  })

  it('분류 필터는 최신 50편 밖까지 적용되고 none의 둘째 쪽이 누락 없이 이어진다', async () => {
    const modeledId = 'Cat_vid-002'
    const undecidedId = 'Cat_vid-003'
    await insertSummarizedVideo(modeledId, oldModel, [at(1)])
    await insertClassificationRevision(modeledId, 'UNCLASSIFIED')
    await insertSummarizedVideo(undecidedId, oldModel, [at(2)])
    for (let index = 0; index < 50; index++) {
      await insertSummarizedVideo(feedVideoId(index), oldModel, [at(index < 2 ? 1.25 : 1.5)])
    }
    await pool.query(
      `UPDATE pipeline.summary_revisions SET created_at = created_at + INTERVAL '1 microsecond'
       WHERE video_id IN ($1, $2)`,
      [feedVideoId(0), feedVideoId(1)],
    )

    const { items, nextCursor } = await categoryService.getCategoryList('none')
    expect(items).toHaveLength(50)
    expect(items.map(({ videoId }) => videoId)).toEqual([
      undecidedId,
      ...Array.from({ length: 49 }, (_, index) => feedVideoId(49 - index)),
    ])
    expect(items[0]).toMatchObject({
      videoId: undecidedId,
      category: null,
      source: null,
      modelClassification: null,
      decidedAt: null,
    })
    const modeled = await categoryService.getCategoryList('UNCLASSIFIED')
    expect(modeled.items).toHaveLength(1)
    expect(modeled.items[0]).toMatchObject({
      videoId: modeledId,
      category: 'UNCLASSIFIED',
      source: 'model',
    })
    expect(nextCursor).not.toBeNull()
    const lastPage = await categoryService.getCategoryList('none', nextCursor ?? undefined)
    expect(lastPage.items.map(({ videoId }) => videoId)).toEqual([feedVideoId(0)])
    expect(lastPage.nextCursor).toBeNull()
  })
})

describe('추천 지정', () => {
  it('같은 영상의 사유를 갱신해도 이력이 새로 쌓이고 해제 후 이전 행들이 남는다', async () => {
    const videoId = 'Feed_vid-00'
    await insertSummarizedVideo(videoId, oldModel, [at(1)])
    await insertClassificationRevision(videoId, 'DEV')

    await service.updateFeaturedVideo({ videoId, reasonText: '첫 추천' }, 'admin-first')
    await service.updateFeaturedVideo({ videoId, reasonText: '다시 추천' }, 'admin-second')
    await expect(service.getFeaturedVideo()).resolves.toMatchObject({
      videoId,
      featuredBy: 'admin-second',
      reasonText: '다시 추천',
    })
    const { rows } = await pool.query(
      `SELECT video_id, featured_by, reason_text, unfeatured_by, unfeatured_at
       FROM catalog.featured_videos ORDER BY id`,
    )
    expect(rows).toEqual([
      {
        video_id: videoId,
        featured_by: 'admin-first',
        reason_text: '첫 추천',
        unfeatured_by: 'admin-second',
        unfeatured_at: expect.any(Date),
      },
      {
        video_id: videoId,
        featured_by: 'admin-second',
        reason_text: '다시 추천',
        unfeatured_by: null,
        unfeatured_at: null,
      },
    ])

    await service.deleteFeaturedVideo('admin-clear')
    await service.deleteFeaturedVideo('admin-repeat')
    await expect(service.getFeaturedVideo()).resolves.toBeNull()
    const history = await pool.query(
      'SELECT unfeatured_by, unfeatured_at FROM catalog.featured_videos ORDER BY id',
    )
    expect(history.rows).toEqual([
      { unfeatured_by: 'admin-second', unfeatured_at: expect.any(Date) },
      { unfeatured_by: 'admin-clear', unfeatured_at: expect.any(Date) },
    ])
  })

  it('서로 다른 영상의 활성 행을 동시에 삽입해도 DB는 한 건만 허용한다', async () => {
    const insert = 'INSERT INTO catalog.featured_videos (video_id, featured_by) VALUES ($1, $2)'
    const results = await Promise.allSettled([
      pool.query(insert, ['Feed_vid-00', 'admin-first']),
      pool.query(insert, ['Feed_vid-01', 'admin-second']),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results).toContainEqual({
      status: 'rejected',
      reason: expect.objectContaining({
        code: '23505',
        constraint: 'featured_videos_one_active_idx',
      }),
    })
    const active = await pool.query(
      'SELECT video_id FROM catalog.featured_videos WHERE unfeatured_at IS NULL',
    )
    expect(active.rows).toHaveLength(1)
  })

  it('추천 영상의 채널 승인이 취소되면 최신 공개 영상으로 대체하고 재승인 시 지정이 복구된다', async () => {
    const manualId = 'Feed_vid-00'
    const latestId = 'Feed_vid-01'
    await review(otherChannelId, 'approved')
    await insertSummarizedVideo(manualId, oldModel, [at(1)], undefined, { channel: otherChannelId })
    await insertSummarizedVideo(latestId, oldModel, [at(2)])
    await insertClassificationRevision(manualId, 'DEV')
    await insertClassificationRevision(latestId, 'DEV')
    await service.updateFeaturedVideo({ videoId: manualId }, 'admin-first')
    expect((await service.getVideoList(undefined)).featured).toMatchObject({
      source: 'manual',
      video: { videoId: manualId },
    })

    await review(otherChannelId, 'rejected')
    expect((await service.getVideoList(undefined)).featured).toMatchObject({
      source: 'latest',
      video: { videoId: latestId },
    })
    await expect(
      service.updateFeaturedVideo({ videoId: manualId }, 'admin-second'),
    ).rejects.toMatchObject({
      status: 409,
    })
    await expect(service.getFeaturedVideo()).resolves.toMatchObject({
      videoId: manualId,
      featuredBy: 'admin-first',
      reasonText: null,
    })

    await review(otherChannelId, 'approved')
    expect((await service.getVideoList(undefined)).featured).toMatchObject({
      source: 'manual',
      video: { videoId: manualId },
    })
  })
})

describe('공개 목록(getVideoList)', () => {
  it('서울 기준 업로드 날짜가 최신인 영상부터, 같은 날이면 조회수 순으로 주고 통계가 없으면 그날 맨 뒤다', async () => {
    const older = feedVideoId(0)
    const missingStats = feedVideoId(1)
    const lowerViews = feedVideoId(2)
    const higherViews = feedVideoId(3)
    const uploads = [
      [older, at(-541)],
      [missingStats, at(-1)],
      [lowerViews, at(-10)],
      [higherViews, at(-540)],
    ] as const
    for (const [index, [videoId, publishedAt]] of uploads.entries()) {
      await insertSummarizedVideo(videoId, oldModel, [at(5 - index)], undefined, { publishedAt })
      await insertClassificationRevision(videoId, 'DEV')
    }
    await insertFeedStats(older, 1000)
    await insertFeedStats(lowerViews, 0)
    await insertFeedStats(higherViews, 20)

    const page = await service.getVideoList(undefined)
    expect(page.items.map((item) => [item.videoId, item.stats?.viewCount ?? null])).toEqual([
      [higherViews, 20],
      [lowerViews, 0],
      [missingStats, null],
      [older, 1000],
    ])
    expect(page.featured).toEqual({ video: page.items[0], source: 'latest' })
  })

  it('공개 조건을 만족하는 영상 20건을 먼저 주고 통계가 없는 경계에서 중복·누락 없이 이어 받는다', async () => {
    const knownStatsCount = PUBLIC_VIDEO_PAGE_SIZE - 1
    for (let index = 0; index < PUBLIC_VIDEO_PAGE_SIZE + 3; index += 1) {
      const videoId = feedVideoId(index)
      const publishedAt = index === 22 ? at(-541) : at(-540)
      await insertSummarizedVideo(videoId, oldModel, [at(index)], undefined, { publishedAt })
      await insertClassificationRevision(videoId, 'DEV')
      if (index < knownStatsCount) await insertFeedStats(videoId, 100 - index)
    }
    await insertFeedStats(feedVideoId(22), 1000)

    // 같은 날짜의 공개 대상보다 먼저 정렬되는 비공개 영상도 LIMIT 전에 제외한다.
    await review(otherChannelId, 'on_hold')
    const held = 'Hold_vid-01'
    const manual = 'Manu_vid-01'
    await insertSummarizedVideo(held, oldModel, [at(4)], undefined, { channel: otherChannelId })
    await insertSummarizedVideo(manual, oldModel, [at(4)], undefined, { channel: null })
    for (const videoId of [held, manual]) {
      await insertClassificationRevision(videoId, 'DEV')
      await insertFeedStats(videoId, 1000)
    }
    await insertJob('Feed_rep-00', 'transcribe', 'large-v3', 1, at(0))
    await insertTranscriptRevision('Feed_rep-00', repetition)

    const first = await service.getVideoList(undefined)
    expect(first.items.map((item) => item.videoId)).toEqual([
      ...Array.from({ length: knownStatsCount }, (_, index) => feedVideoId(index)),
      feedVideoId(21),
    ])
    expect(first.nextCursor).not.toBeNull()

    const second = await service.getVideoList(first.nextCursor ?? undefined)
    expect(second.items.map((item) => item.videoId)).toEqual([20, 19, 22].map(feedVideoId))
    expect(second.nextCursor).toBeNull()
  })

  it('정기 갱신 통계가 없으면 수집 시점 통계를 싣고 있으면 정기 갱신 값이 이기며, 조회수 정렬·커서도 같은 합친 값을 쓴다', async () => {
    const sameDay = at(-540)
    for (let index = 0; index <= PUBLIC_VIDEO_PAGE_SIZE; index += 1) {
      const videoId = feedVideoId(index)
      await insertSummarizedVideo(videoId, oldModel, [at(index)], undefined, {
        withTranscribe: false,
      })
      await insertClassificationRevision(videoId, 'DEV')
      if (index < PUBLIC_VIDEO_PAGE_SIZE - 1) await insertFeedStats(videoId, 100 - index)
    }
    // 첫 쪽 마지막(경계) 영상은 수집 시점 통계만, 다음 영상은 정기 갱신 40이 수집 시점 90을 이긴다
    const collectedOnly = feedVideoId(PUBLIC_VIDEO_PAGE_SIZE - 1)
    const periodicWins = feedVideoId(PUBLIC_VIDEO_PAGE_SIZE)
    const collectedStats = new Map([
      [collectedOnly, { viewCount: 50, likeCount: null }],
      [periodicWins, { viewCount: 90, likeCount: 7 }],
    ])
    await insertCollectedVideos(
      channelId,
      Array.from({ length: PUBLIC_VIDEO_PAGE_SIZE + 1 }, (_, index) => {
        const videoId = feedVideoId(index)
        return { videoId, publishedAt: sameDay, stats: collectedStats.get(videoId) ?? null }
      }),
    )
    await insertFeedStats(periodicWins, 40)

    const first = await service.getVideoList(undefined)
    expect(first.items.map((item) => item.videoId)).toEqual(
      Array.from({ length: PUBLIC_VIDEO_PAGE_SIZE }, (_, index) => feedVideoId(index)),
    )
    const collectedOnlyStats = { viewCount: 50, likeCount: null, fetchedAt: at(-30).toISOString() }
    expect(first.items.at(-1)?.stats).toEqual(collectedOnlyStats)

    const second = await service.getVideoList(first.nextCursor ?? undefined)
    expect(second.items.map((item) => [item.videoId, item.stats])).toEqual([
      [periodicWins, { viewCount: 40, likeCount: null, fetchedAt: at(10).toISOString() }],
    ])
    expect((await service.getVideo(collectedOnly)).stats).toEqual(collectedOnlyStats)
    expect((await service.getVideo(periodicWins)).stats?.viewCount).toBe(40)
  })

  it('요청 분류를 필터하고 최신 관리자 결정을 우선하며 UNCLASSIFIED와 분류 없음은 제외한다', async () => {
    const dev = feedVideoId(1)
    const news = feedVideoId(2)
    const overridden = feedVideoId(3)
    const unclassified = feedVideoId(4)
    const undecided = feedVideoId(5)
    for (const videoId of [dev, news, overridden, unclassified, undecided]) {
      await insertSummarizedVideo(videoId, oldModel, [at(1)])
    }
    await insertClassificationRevision(dev, 'DEV')
    await insertClassificationRevision(news, 'NEWS')
    await insertClassificationRevision(overridden, 'DEV')
    await insertClassificationRevision(unclassified, 'UNCLASSIFIED')
    await categoryService.updateVideoCategory(overridden, { category: 'DEV' })
    await categoryService.updateVideoCategory(overridden, { category: 'NEWS' })

    const main = await service.getVideoList(undefined)
    expect(main.items.map(({ videoId, category }) => [videoId, category])).toEqual([[dev, 'DEV']])
    const newsPage = await service.getVideoList(undefined, 'NEWS')
    expect(newsPage.items.map(({ videoId, category }) => [videoId, category])).toEqual([
      [overridden, 'NEWS'],
      [news, 'NEWS'],
    ])
    expect(newsPage.featured).toBeNull()
  })
})

describe('현재 승인 채널', () => {
  it('승인 채널의 심사용 최근 업로드·승인 수집 영상은 보이고, 판정 없는 채널과 채널을 모르는 영상은 목록에서 빠지고 상세가 404다', async () => {
    await insertSummarizedVideo('Scr_vid-001', oldModel, [at(3)])
    await insertSummarizedVideo('Col_vid-001', oldModel, [at(2)], undefined, { channel: null })
    await insertCollectedVideos(channelId, [{ videoId: 'Col_vid-001' }])
    await insertSummarizedVideo('New_chn-001', oldModel, [at(1)], undefined, {
      channel: otherChannelId,
    })
    await insertSummarizedVideo('Man_vid-001', oldModel, [at(0)], undefined, { channel: null })
    await insertClassificationRevision('Scr_vid-001', 'DEV')
    await insertClassificationRevision('Col_vid-001', 'DEV')
    await insertClassificationRevision('New_chn-001', 'DEV')
    await insertClassificationRevision('Man_vid-001', 'DEV')

    const { items } = await service.getVideoList(undefined)
    expect(items.map((item) => item.videoId)).toEqual(['Scr_vid-001', 'Col_vid-001'])
    await expect(service.getVideo('Col_vid-001')).resolves.toMatchObject({
      videoId: 'Col_vid-001',
    })
    await expect(service.getVideo('New_chn-001')).rejects.toMatchObject({ status: 404 })
    await expect(service.getVideo('Man_vid-001')).rejects.toMatchObject({ status: 404 })
  })

  it('최신 판정이 보류·거절·심사 초기화면 목록·상세에서 사라지고, 다시 승인하면 다시 보인다', async () => {
    await insertSummarizedVideo('Rev_vid-001', oldModel, [at(1)])
    await insertClassificationRevision('Rev_vid-001', 'DEV')

    for (const status of ['on_hold', 'rejected', 'reset'] as const) {
      await review(channelId, status)
      expect((await service.getVideoList(undefined)).items).toEqual([])
      await expect(service.getVideo('Rev_vid-001')).rejects.toMatchObject({ status: 404 })

      await review(channelId, 'approved')
      expect((await service.getVideoList(undefined)).items.map((item) => item.videoId)).toEqual([
        'Rev_vid-001',
      ])
      await expect(service.getVideo('Rev_vid-001')).resolves.toMatchObject({
        videoId: 'Rev_vid-001',
      })
    }
  })
})

describe('대표 요약', () => {
  it('같은 요약 잡에 세대가 여럿이면 최신 세대 요약을 목록과 상세 모두에 싣는다', async () => {
    await insertSummarizedVideo('Gen_vid-001', oldModel, [at(1), at(5)])
    await insertClassificationRevision('Gen_vid-001', 'DEV')

    const { items } = await service.getVideoList(undefined)
    expect(items).toEqual([
      expect.objectContaining({ oneLine: '합성 요약 2세대', summarizedAt: at(5).toISOString() }),
    ])
    const detail = await service.getVideo('Gen_vid-001')
    expect(detail).toMatchObject({ oneLine: '합성 요약 2세대', summarizedAt: at(5).toISOString() })
  })

  it('요약 잡이 여럿이면 관리자 상세와 같은 대표 잡(마지막 변경 잡)의 요약이다', async () => {
    // 예전 모델 요약 잡은 리비전이 더 늦게 저장됐어도 대표 잡이 아니다
    await insertSummarizedVideo('Rep_vid-001', oldModel, [at(9)], at(2))
    await insertSummarizedVideo('Rep_vid-001', newModel, [at(3)], at(4), { withTranscribe: false })
    await insertClassificationRevision('Rep_vid-001', 'DEV')

    const admin = await pipelineService.getVideoResult('Rep_vid-001', {})
    const detail = await service.getVideo('Rep_vid-001')
    expect(admin.summary?.summaryModel).toBe(newModel)
    expect(detail.oneLine).toBe(admin.summary?.oneLine)
    expect(detail.summarizedAt).toBe(admin.summary?.createdAt)
    const { items } = await service.getVideoList(undefined)
    expect(items.map((item) => item.summarizedAt)).toEqual([at(3).toISOString()])
  })

  it('요약이 없는 영상(반복으로 요약 잡 없음·잡 없음)은 상세가 404다', async () => {
    await insertJob('Feed_rep-00', 'transcribe', 'large-v3', 1, at(0))
    await insertTranscriptRevision('Feed_rep-00', repetition)

    await expect(service.getVideo('Feed_rep-00')).rejects.toMatchObject({ status: 404 })
    await expect(service.getVideo('No_jobs-000')).rejects.toMatchObject({ status: 404 })
  })
})

describe('영상 정보', () => {
  it('영상의 제목·채널 이름·게시 시각을 목록과 상세에 싣는다', async () => {
    await insertSummarizedVideo('Info_vid-01', oldModel, [at(2)])
    await insertClassificationRevision('Info_vid-01', 'DEV')

    const { items } = await service.getVideoList(undefined)
    expect(items).toEqual([
      {
        videoId: 'Info_vid-01',
        category: 'DEV',
        title: '합성 영상 제목',
        channelTitle: '합성 채널',
        publishedAt: at(-60).toISOString(),
        oneLine: '합성 요약 1세대',
        summarizedAt: at(2).toISOString(),
        stats: null,
      },
    ])
    expect(await service.getVideo('Info_vid-01')).toMatchObject({
      title: '합성 영상 제목',
      channelTitle: '합성 채널',
      publishedAt: at(-60).toISOString(),
    })
  })
})

describe('공개 영상 통계 수집', () => {
  it('공개 대상만 요청하고, 연속 누락 시 최초 시각과 기존 수치를 유지하며 재등장하면 누락을 해제한다', async () => {
    const knownId = 'Feed_vid-00'
    const newId = 'Feed_vid-01'
    await insertSummarizedVideo(knownId, oldModel, [at(1)])
    await insertSummarizedVideo(newId, oldModel, [at(2)])
    await insertClassificationRevision(knownId, 'DEV')
    await insertClassificationRevision(newId, 'DEV')
    await review(otherChannelId, 'approved')
    await insertSummarizedVideo('Rev_vid-001', oldModel, [at(3)], undefined, {
      channel: otherChannelId,
    })
    await review(otherChannelId, 'rejected')
    await insertScreenedVideo('No_summary1', channelId)

    fetchVideoStats.mockResolvedValueOnce({
      samples: [sampleStats(knownId, 400n)],
      missingIds: [newId],
      fetchedAt: at(10),
    })
    await statsScheduler.runVideoStatsCycle()
    expect(fetchVideoStats).toHaveBeenCalledWith([knownId, newId])
    expect((await service.getVideo(newId)).stats).toBeNull()
    const { rows: firstMissing } = await pool.query(
      `SELECT view_count, like_count, comment_count, fetched_at, missing_since
       FROM catalog.video_stats WHERE video_id = $1`,
      [newId],
    )
    expect(firstMissing).toEqual([
      {
        view_count: null,
        like_count: null,
        comment_count: null,
        fetched_at: null,
        missing_since: at(10),
      },
    ])

    await makeStatsDue()
    fetchVideoStats.mockResolvedValueOnce({
      samples: [],
      missingIds: [knownId, newId],
      fetchedAt: at(20),
    })
    await statsScheduler.runVideoStatsCycle()
    await makeStatsDue()
    fetchVideoStats.mockResolvedValueOnce({
      samples: [],
      missingIds: [knownId, newId],
      fetchedAt: at(30),
    })
    await statsScheduler.runVideoStatsCycle()
    const { rows: missing } = await pool.query(
      'SELECT video_id, missing_since FROM catalog.video_stats ORDER BY video_id',
    )
    expect(missing).toEqual([
      { video_id: knownId, missing_since: at(20) },
      { video_id: newId, missing_since: at(10) },
    ])
    expect((await service.getVideo(knownId)).stats).toEqual({
      viewCount: 400,
      likeCount: null,
      fetchedAt: at(10).toISOString(),
    })

    await makeStatsDue()
    fetchVideoStats.mockResolvedValueOnce({
      samples: [sampleStats(knownId, 490n), sampleStats(newId, 0n)],
      missingIds: [],
      fetchedAt: at(40),
    })
    await statsScheduler.runVideoStatsCycle()
    const { rows: latest } = await pool.query(
      'SELECT video_id, view_count, missing_since FROM catalog.video_stats ORDER BY video_id',
    )
    expect(latest).toEqual([
      { video_id: knownId, view_count: '490', missing_since: null },
      { video_id: newId, view_count: '0', missing_since: null },
    ])
    const { rows: history } = await pool.query(
      'SELECT video_id, view_count, fetched_at FROM catalog.video_stats_history ORDER BY fetched_at, video_id',
    )
    expect(history).toEqual([
      { video_id: knownId, view_count: '400', fetched_at: at(10) },
      { video_id: knownId, view_count: '490', fetched_at: at(40) },
      { video_id: newId, view_count: '0', fetched_at: at(40) },
    ])
  })

  it.each([
    ['수집 시각만 있음', null, null, null, at(10), at(20)],
    ['조회수만 있음', 1, null, null, null, at(20)],
    ['미수집 상태에 좋아요 수가 있음', null, 1, null, null, at(20)],
    ['미수집 상태에 댓글 수가 있음', null, null, 1, null, at(20)],
    ['미수집 상태에 누락 시각이 없음', null, null, null, null, null],
  ])(
    '현재 통계는 잘못된 상태를 거부한다: %s',
    async (_label, viewCount, likeCount, commentCount, fetchedAt, missingSince) => {
      await expect(
        pool.query(
          `INSERT INTO catalog.video_stats
       (video_id, view_count, like_count, comment_count, fetched_at, missing_since)
       VALUES ($1, $2, $3, $4, $5, $6)`,
          ['Feed_vid-00', viewCount, likeCount, commentCount, fetchedAt, missingSince],
        ),
      ).rejects.toMatchObject({ code: '23514', constraint: 'video_stats_sample_state_check' })
    },
  )

  it('이력 INSERT가 실패한 묶음은 현재 값도 되돌리고 다음 묶음은 커밋한다', async () => {
    for (let index = 0; index <= 50; index += 1) {
      await insertSummarizedVideo(feedVideoId(index), oldModel, [at(1)])
    }
    fetchVideoStats.mockImplementation(async (ids) => ({
      samples: ids.map((videoId) => sampleStats(videoId, videoId === feedVideoId(0) ? 999n : 250n)),
      missingIds: [],
      fetchedAt: at(10),
    }))
    await pool.query(
      'ALTER TABLE catalog.video_stats_history ADD CONSTRAINT reject_test_sample CHECK (view_count <> 999)',
    )
    try {
      await statsScheduler.runVideoStatsCycle()
      for (const table of ['video_stats', 'video_stats_history']) {
        const { rows } = await pool.query(`SELECT video_id FROM catalog.${table}`)
        expect(rows).toEqual([{ video_id: feedVideoId(50) }])
      }
      const { rows } = await pool.query(
        'SELECT last_succeeded_at, last_failed_at FROM catalog.video_stats_schedule',
      )
      expect(rows).toEqual([{ last_succeeded_at: null, last_failed_at: expect.any(Date) }])
      // 다른 jobs가 실패 직후 시작해도 이미 시도한 주기는 다시 실행하지 않는다.
      await statsScheduler.runVideoStatsCycle()
      expect(fetchVideoStats).toHaveBeenCalledTimes(2)
    } finally {
      await pool.query('ALTER TABLE catalog.video_stats_history DROP CONSTRAINT reject_test_sample')
    }
  })

  it('같은 시각에 다른 DB 세션이 수집을 확인해도 한 세션만 외부 API를 호출한다', async () => {
    const id = 'Feed_vid-00'
    await insertSummarizedVideo(id, oldModel, [at(1)])
    const entered = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    fetchVideoStats.mockImplementation(async () => {
      entered.resolve()
      await finish.promise
      return { samples: [sampleStats(id, 77n)], missingIds: [], fetchedAt: at(10) }
    })

    const first = statsScheduler.runVideoStatsCycle()
    try {
      await Promise.race([entered.promise, first])
      await statsScheduler.runVideoStatsCycle()
    } finally {
      finish.resolve()
      await first
    }
    await statsScheduler.runVideoStatsCycle()
    expect(fetchVideoStats).toHaveBeenCalledTimes(1)
  })
})

function sampleStats(videoId: string, viewCount: bigint) {
  return { videoId, viewCount, likeCount: null, commentCount: 1n }
}

async function insertFeedStats(videoId: string, viewCount: number): Promise<void> {
  await pool.query(
    'INSERT INTO catalog.video_stats (video_id, view_count, fetched_at) VALUES ($1, $2, $3)',
    [videoId, viewCount, at(10)],
  )
}

async function makeStatsDue(): Promise<void> {
  await pool.query(
    "UPDATE catalog.video_stats_schedule SET last_succeeded_at = NOW() - INTERVAL '13 hours'",
  )
}

function at(minutes: number): Date {
  return new Date(t0 + minutes * MINUTE)
}

function feedVideoId(index: number): string {
  return `Feed_vid-${String(index).padStart(2, '0')}`
}

function transcribeKey(videoId: string): string {
  return `transcribe-${videoId}-large-v3`
}

function summarizeKey(videoId: string, summaryModel: string): string {
  return `summarize-${videoId}-large-v3--${encodeURIComponent(summaryModel)}`
}

/**
 * 전사 잡(완료·리비전)과 요약 잡 하나, 요약 리비전을 세대 순서대로 넣는다(revisionTimes[i] = i+1세대 저장 시각).
 * 요약 잡의 마지막 변경 시각은 jobUpdatedAt(기본: 마지막 리비전 시각)이다. 전사 잡을 넣을 때 channel(기본: 승인 채널)의
 * 심사용 최근 업로드로 영상을 넣는다(null이면 채널을 모르는 수동 제출 영상)
 */
async function insertSummarizedVideo(
  videoId: string,
  summaryModel: string,
  revisionTimes: readonly Date[],
  jobUpdatedAt: Date = revisionTimes.at(-1) as Date,
  {
    withTranscribe = true,
    channel = channelId,
    publishedAt = at(-60),
  }: { withTranscribe?: boolean; channel?: string | null; publishedAt?: Date } = {},
): Promise<void> {
  if (withTranscribe) {
    if (channel !== null) await insertScreenedVideo(videoId, channel, publishedAt)
    await insertJob(videoId, 'transcribe', 'large-v3', 1, at(-120))
    await insertTranscriptRevision(videoId, null)
  }
  await insertJob(videoId, 'summarize', summaryModel, revisionTimes.length, jobUpdatedAt)
  for (const [index, createdAt] of revisionTimes.entries()) {
    await insertSummaryRevision(videoId, summaryModel, index + 1, createdAt)
  }
}

async function insertJob(
  videoId: string,
  kind: 'transcribe' | 'summarize',
  model: string,
  generation: number,
  updatedAt: Date,
): Promise<void> {
  const params =
    kind === 'transcribe'
      ? { videoId, whisperModel: model }
      : { videoId, transcriptJobKey: transcribeKey(videoId), summaryModel: model }
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, updated_at)
     VALUES ($1, $2, $3, $4, 'COMPLETED', $5, 1, $6)`,
    [
      kind === 'transcribe' ? transcribeKey(videoId) : summarizeKey(videoId, model),
      kind,
      videoId,
      params,
      generation,
      updatedAt,
    ],
  )
}

async function insertTranscriptRevision(
  videoId: string,
  revisionRepetition: typeof repetition | null,
): Promise<void> {
  await pool.query(
    `INSERT INTO pipeline.transcript_revisions (job_key, generation, lease_epoch, video_id, whisper_model, language, transcript, repetition, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, 'large-v3', 'ko', $3, $4, $5, 'worker-public', $6)`,
    [
      transcribeKey(videoId),
      videoId,
      { source: 'whisper', model: 'large-v3', language: 'ko', segments: [] },
      revisionRepetition,
      'e'.repeat(64),
      at(-120),
    ],
  )
}

async function insertSummaryRevision(
  videoId: string,
  summaryModel: string,
  generation: number,
  createdAt: Date,
): Promise<void> {
  const summary = {
    model: summaryModel,
    createdAtMs: createdAt.getTime(),
    attempts: 1,
    oneLine: `합성 요약 ${generation}세대`,
    keyPoints: ['합성 핵심'],
    details: [{ start: 1, content: '합성 상세' }],
    terms: [],
    watchPoints: [],
    aiTech: [],
    generalTech: [],
  }
  await pool.query(
    `INSERT INTO pipeline.summary_revisions (job_key, generation, lease_epoch, video_id, summary_model, summary, digest, worker_id, created_at)
     VALUES ($1, $2, 1, $3, $4, $5, $6, 'worker-public', $7)`,
    [
      summarizeKey(videoId, summaryModel),
      generation,
      videoId,
      summaryModel,
      summary,
      'f'.repeat(64),
      createdAt,
    ],
  )
}

async function insertClassificationRevision(
  videoId: string,
  category: ClassificationCategory,
): Promise<number> {
  const params = { videoId, classificationModel: oldModel }
  const jobKey = classifyJobKey(params)
  const createdAt = at(5)
  await pool.query(
    `INSERT INTO pipeline.jobs (job_key, kind, video_id, params, state, generation, attempt, updated_at)
     VALUES ($1, 'classify', $2, $3, 'COMPLETED', 1, 1, $4)`,
    [jobKey, videoId, params, createdAt],
  )
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO pipeline.classification_revisions
       (job_key, generation, lease_epoch, video_id, model, prompt_version, category, runner_up, confidence, reason, digest, worker_id, created_at)
     VALUES ($1, 1, 1, $2, $3, 'synthetic-v1', $4, $5, 'high', '합성 분류 이유', $6, 'worker-public', $7)
     RETURNING id::int AS id`,
    [
      jobKey,
      videoId,
      oldModel,
      category,
      category === 'NEWS' ? 'DEV' : 'NEWS',
      'a'.repeat(64),
      createdAt,
    ],
  )
  return rows[0].id
}

async function insertChannel(channel: string, title: string): Promise<void> {
  await pool.query(
    `INSERT INTO discovery.channel_candidates (channel_id, title, description, hidden_subscriber_count, decision, reasons, signals, rule_version, evaluated_at)
     VALUES ($1, $2, '', FALSE, 'pass', '[]', '{}', 'synthetic', NOW())`,
    [channel, title],
  )
}

/** 관리자 판정을 저장한다(최신 판정이 된다) */
async function review(channel: string, status: ReviewStatus): Promise<void> {
  await discoveryService.saveChannelReview(
    channel,
    randomUUID(),
    { status, reasonCode: reasonCodes[status] },
    'synthetic-admin',
  )
}

async function insertScreenedVideo(
  videoId: string,
  channel: string,
  publishedAt = at(-60),
): Promise<void> {
  await pool.query(
    "INSERT INTO discovery.channel_videos (video_id, channel_id, title, description, published_at) VALUES ($1, $2, '합성 영상 제목', '', $3)",
    [videoId, channel, publishedAt],
  )
}

/** 채널의 최신 승인 아래 수집 실행 하나와 그 수집 영상들(수집 시점 통계가 있으면 at(-30)에 받은 값)을 넣는다 */
async function insertCollectedVideos(
  channel: string,
  videos: readonly CollectedVideoInput[],
): Promise<void> {
  const { rows } = await pool.query(
    `INSERT INTO discovery.channel_collections (channel_id, reason, approval_label_id, started_at)
     SELECT $1, 'manual', MAX(id), $2 FROM discovery.human_labels WHERE channel_id = $1
     RETURNING id`,
    [channel, at(-30)],
  )
  for (const { videoId, publishedAt = at(-50), stats = null } of videos) {
    await pool.query(
      `INSERT INTO discovery.collected_videos (video_id, channel_id, collection_id, title, description, published_at, duration_seconds, collected_at, view_count, like_count, stats_fetched_at)
       VALUES ($1, $2, $3, '합성 수집 영상 제목', '', $4, 600, $5, $6, $7, $8)`,
      [
        videoId,
        channel,
        rows[0].id,
        publishedAt,
        at(-30),
        stats?.viewCount ?? null,
        stats?.likeCount ?? null,
        stats === null ? null : at(-30),
      ],
    )
  }
}
