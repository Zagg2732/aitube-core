import { Test } from '@nestjs/testing'
import { describe, expect, it, vi } from 'vitest'
import { YOUTUBE_CONFIG } from '../../../src/common/config/api-config.module.js'
import {
  DatabaseModule,
  type DatabaseTransaction,
} from '../../../src/common/database/database.module.js'
import { MongoModule } from '../../../src/common/mongo/mongo.module.js'
import {
  RawLogSaveError,
  YouTubeQuotaExceededError,
} from '../../../src/common/youtube/youtube-list.client.js'
import { YouTubeRawLogRepository } from '../../../src/common/youtube/youtube-raw-log.repository.js'
import { CatalogStatsSchedulerModule } from '../../../src/modules/catalog/catalog.module.js'
import { CatalogStatsSchedulerService } from '../../../src/modules/catalog/catalog.service.js'
import {
  VIDEO_STATS_CLIENT_FACTORY,
  type YouTubeVideoStatsClient,
} from '../../../src/modules/catalog/client/youtube-video-stats.client.js'
import { VIDEO_STATS_INTERVAL_MS } from '../../../src/modules/catalog/domain/video-stats.js'
import { VideoStatsRepository } from '../../../src/modules/catalog/repository/video-stats.repository.js'
import { PipelineSummaryService } from '../../../src/modules/pipeline/pipeline.service.js'

const videoIds = Array.from({ length: 51 }, (_, index) => `Stats_${String(index).padStart(5, '0')}`)

describe('영상 통계 주기 조기 중단', () => {
  it.each([
    ['일일 쿼터 초과', new YouTubeQuotaExceededError()],
    ['원본 로그 저장 실패', new RawLogSaveError()],
  ])('%s가 나면 남은 묶음을 요청하지 않고 주기를 실패로 기록한다', async (_label, error) => {
    const fetchVideoStats = vi
      .fn<YouTubeVideoStatsClient['fetchVideoStats']>()
      .mockRejectedValue(error)
    const saveVideoStatsBatch = vi.fn<VideoStatsRepository['saveVideoStatsBatch']>()
    const recordOutcome = vi.fn<(hasSucceeded: boolean) => void>()
    const runDueVideoStatsRefresh = vi.fn<VideoStatsRepository['runDueVideoStatsRefresh']>(
      async (refresh) => {
        recordOutcome(await refresh({} as DatabaseTransaction))
        return VIDEO_STATS_INTERVAL_MS
      },
    )
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, MongoModule, CatalogStatsSchedulerModule],
    })
      .overrideProvider(YOUTUBE_CONFIG)
      .useValue({ apiKey: 'synthetic-stats-key' })
      .overrideProvider(VIDEO_STATS_CLIENT_FACTORY)
      .useValue(() => ({ fetchVideoStats }))
      .overrideProvider(YouTubeRawLogRepository)
      .useValue({ ensureIndexes: async () => {} })
      .overrideProvider(PipelineSummaryService)
      .useValue({ listLatestSummaryVideoIds: async () => videoIds })
      .overrideProvider(VideoStatsRepository)
      .useValue({ runDueVideoStatsRefresh, saveVideoStatsBatch })
      .compile()

    try {
      await moduleRef.get(CatalogStatsSchedulerService).runVideoStatsCycle()

      expect(fetchVideoStats.mock.calls).toEqual([[videoIds.slice(0, 50)]])
      expect(saveVideoStatsBatch).not.toHaveBeenCalled()
      expect(recordOutcome).toHaveBeenCalledWith(false)
    } finally {
      await moduleRef.close()
    }
  })
})
