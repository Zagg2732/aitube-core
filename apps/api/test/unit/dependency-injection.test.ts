// 클래스 의존성은 @Inject 없이 생성자 타입 메타데이터(design:paramtypes)로 주입된다(구조 정본 §8).
// 테스트 변환기(Vitest 기본 Oxc)가 메타데이터를 내지 않거나, 주입 클래스를 import type으로 가져와 메타데이터가 Object가 되면
// 실제 모듈 조립에서 주입이 어긋나 실패한다. DB·Mongo는 부팅 때 연결하지 않으므로 접속 없음.
import 'reflect-metadata'
import type { ModuleMetadata } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule, JobsAppModule } from '../../src/app.module.js'
import { DatabaseModule } from '../../src/common/database/database.module.js'
import { YouTubeRawLogRepository } from '../../src/common/youtube/youtube-raw-log.repository.js'
import { AdminAuthController } from '../../src/modules/admin-auth/admin-auth.controller.js'
import { AdminAuthService } from '../../src/modules/admin-auth/admin-auth.service.js'
import {
  AdminJobListController,
  CatalogCategoryController,
  CatalogController,
  CatalogFeaturedVideoController,
} from '../../src/modules/catalog/catalog.controller.js'
import {
  AdminJobListService,
  CatalogCategoryService,
  CatalogPublicVideoService,
  CatalogService,
  CatalogStatsSchedulerService,
} from '../../src/modules/catalog/catalog.service.js'
import { AdminJobListRepository } from '../../src/modules/catalog/repository/admin-job-list.repository.js'
import { CategoryDecisionRepository } from '../../src/modules/catalog/repository/category-decision.repository.js'
import { FeaturedVideoRepository } from '../../src/modules/catalog/repository/featured-video.repository.js'
import { PublicFeedRepository } from '../../src/modules/catalog/repository/public-feed.repository.js'
import { PublicVideoIdsRepository } from '../../src/modules/catalog/repository/public-video-ids.repository.js'
import { VideoStatsRepository } from '../../src/modules/catalog/repository/video-stats.repository.js'
import { DiscoveryController } from '../../src/modules/discovery/discovery.controller.js'
import {
  DiscoveryCollectionReportService,
  DiscoveryCollectionService,
  DiscoveryService,
  DiscoveryVideoService,
} from '../../src/modules/discovery/discovery.service.js'
import { ChannelCollectionRepository } from '../../src/modules/discovery/repository/channel-collection.repository.js'
import { DiscoveryRepository } from '../../src/modules/discovery/repository/discovery.repository.js'
import { HealthController } from '../../src/modules/health/health.controller.js'
import { HealthService } from '../../src/modules/health/health.service.js'
import { OpsController } from '../../src/modules/ops/ops.controller.js'
import {
  OpsDailySummaryReportService,
  OpsDailySummarySchedulerService,
  OpsEventDeliveryService,
} from '../../src/modules/ops/ops.service.js'
import { OpsEventRepository } from '../../src/modules/ops/repository/ops-event.repository.js'
import { OpsEventDeliveryRepository } from '../../src/modules/ops/repository/ops-event-delivery.repository.js'
import { WorkerAuthGuard } from '../../src/modules/pipeline/guard/worker-auth.guard.js'
import {
  PipelineApprovedChannelController,
  PipelineController,
  PipelineInternalController,
} from '../../src/modules/pipeline/pipeline.controller.js'
import { PipelineSettingsModule } from '../../src/modules/pipeline/pipeline.module.js'
import {
  PipelineChannelCollectionService,
  PipelineCollectionSchedulerService,
  PipelineCompletionService,
  PipelineDailyReportService,
  PipelineFailureService,
  PipelineJobListService,
  PipelineLeaseService,
  PipelinePeriodicCollectionService,
  PipelineReconcilerService,
  PipelineRelayService,
  PipelineSearchSourceService,
  PipelineService,
  PipelineSettingsService,
  PipelineSummaryService,
  PipelineWorkerService,
} from '../../src/modules/pipeline/pipeline.service.js'
import { CollectionJobRepository } from '../../src/modules/pipeline/repository/collection-job.repository.js'
import { DailyReportRepository } from '../../src/modules/pipeline/repository/daily-report.repository.js'
import { JobCompletionRepository } from '../../src/modules/pipeline/repository/job-completion.repository.js'
import { JobListRepository } from '../../src/modules/pipeline/repository/job-list.repository.js'
import { LatestSummaryRepository } from '../../src/modules/pipeline/repository/latest-summary.repository.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'
import { PipelineSettingsRepository } from '../../src/modules/pipeline/repository/pipeline-settings.repository.js'
import { SearchSourceRepository } from '../../src/modules/pipeline/repository/search-source.repository.js'
import { SummarizedVideoClassificationRepository } from '../../src/modules/pipeline/repository/summarized-video-classification.repository.js'
import { EmbedderClient } from '../../src/modules/search/client/embedder.client.js'
import { SearchRepository } from '../../src/modules/search/repository/search.repository.js'
import { SearchIndexRepository } from '../../src/modules/search/repository/search-index.repository.js'
import { SearchController } from '../../src/modules/search/search.controller.js'
import {
  SearchIndexSchedulerService,
  SearchIndexService,
  SearchService,
} from '../../src/modules/search/search.service.js'
import { StatusController } from '../../src/modules/status/status.controller.js'
import { StatusService } from '../../src/modules/status/status.service.js'

type Class = abstract new (...args: never[]) => unknown
type ClassInjection = readonly [consumer: Class, index: number, dependency: Class]

/** [주입받는 클래스, 생성자 매개변수 위치, 주입되는 클래스] — @Inject 없이 타입으로만 받는 곳 전부 */
const CLASS_INJECTIONS: readonly ClassInjection[] = [
  [StatusController, 0, StatusService],
  [HealthController, 0, HealthService],
  [AdminAuthController, 0, AdminAuthService],
  [PipelineController, 0, PipelineService],
  [PipelineService, 0, PipelineRepository],
  [PipelineInternalController, 0, PipelineLeaseService],
  [PipelineInternalController, 1, PipelineCompletionService],
  [PipelineInternalController, 2, PipelineFailureService],
  [PipelineFailureService, 0, PipelineRepository],
  [PipelineCompletionService, 0, JobCompletionRepository],
  [PipelineLeaseService, 0, PipelineRepository],
  [PipelineLeaseService, 1, DiscoveryVideoService],
  [PipelineWorkerService, 0, PipelineRepository],
  [CatalogController, 0, CatalogService],
  [CatalogFeaturedVideoController, 0, CatalogService],
  [CatalogService, 0, PipelineSummaryService],
  [CatalogService, 1, FeaturedVideoRepository],
  [CatalogService, 2, VideoStatsRepository],
  [CatalogService, 3, CategoryDecisionRepository],
  [CatalogService, 4, PublicFeedRepository],
  [PublicFeedRepository, 1, PipelineSummaryService],
  [CatalogCategoryController, 0, CatalogCategoryService],
  [CatalogCategoryService, 0, PipelineSummaryService],
  [CatalogCategoryService, 1, CategoryDecisionRepository],
  [AdminJobListController, 0, AdminJobListService],
  [AdminJobListService, 0, AdminJobListRepository],
  [AdminJobListService, 1, PipelineJobListService],
  [AdminJobListRepository, 1, PipelineJobListService],
  [AdminJobListRepository, 2, PipelineSummaryService],
  [PipelineJobListService, 0, JobListRepository],
  [PipelineJobListService, 1, DiscoveryVideoService],
  [PipelineSummaryService, 0, LatestSummaryRepository],
  [PipelineSummaryService, 1, DiscoveryVideoService],
  [PipelineSummaryService, 2, SummarizedVideoClassificationRepository],
  [WorkerAuthGuard, 0, PipelineWorkerService],
  [PipelineApprovedChannelController, 0, PipelineService],
  [DiscoveryController, 0, DiscoveryService],
  [DiscoveryService, 0, DiscoveryRepository],
  [DiscoveryService, 1, YouTubeRawLogRepository],
  [DiscoveryVideoService, 0, DiscoveryRepository],
  [SearchController, 0, SearchService],
  [SearchService, 0, SearchRepository],
  [SearchService, 1, EmbedderClient],
  [SearchService, 2, PipelineSummaryService],
  [SearchService, 3, CatalogPublicVideoService],
  [OpsController, 0, OpsEventDeliveryService],
  [OpsController, 1, OpsDailySummaryReportService],
  [OpsEventDeliveryService, 0, OpsEventDeliveryRepository],
  [OpsDailySummaryReportService, 0, OpsEventRepository],
  [OpsDailySummaryReportService, 1, DiscoveryCollectionReportService],
  [OpsDailySummaryReportService, 2, PipelineDailyReportService],
  [OpsDailySummaryReportService, 3, CatalogPublicVideoService],
  [DiscoveryCollectionReportService, 0, ChannelCollectionRepository],
  [PipelineDailyReportService, 0, DiscoveryCollectionReportService],
  [PipelineDailyReportService, 1, DailyReportRepository],
  [CatalogPublicVideoService, 0, PublicVideoIdsRepository],
  [PublicVideoIdsRepository, 1, PipelineSummaryService],
]

/** ROLE=jobs(JobsAppModule)에서만 등록되는 클래스 주입 */
const JOBS_CLASS_INJECTIONS: readonly ClassInjection[] = [
  [CatalogStatsSchedulerService, 0, VideoStatsRepository],
  [CatalogStatsSchedulerService, 1, PipelineSummaryService],
  [CatalogStatsSchedulerService, 2, YouTubeRawLogRepository],
  [PipelineSummaryService, 0, LatestSummaryRepository],
  [PipelineSummaryService, 1, DiscoveryVideoService],
  [PipelineSummaryService, 2, SummarizedVideoClassificationRepository],
  [PipelineRelayService, 0, PipelineRepository],
  [PipelineReconcilerService, 0, PipelineRepository],
  [PipelineCollectionSchedulerService, 0, PipelineChannelCollectionService],
  [PipelineCollectionSchedulerService, 1, CollectionJobRepository],
  [PipelineCollectionSchedulerService, 2, DiscoveryCollectionService],
  [PipelinePeriodicCollectionService, 0, PipelineChannelCollectionService],
  [PipelinePeriodicCollectionService, 1, DiscoveryCollectionService],
  [PipelineChannelCollectionService, 0, CollectionJobRepository],
  [PipelineChannelCollectionService, 1, DiscoveryCollectionService],
  [DiscoveryCollectionService, 0, ChannelCollectionRepository],
  [DiscoveryCollectionService, 1, DiscoveryRepository],
  [DiscoveryCollectionService, 2, YouTubeRawLogRepository],
  [SearchIndexSchedulerService, 0, SearchIndexService],
  [SearchIndexService, 0, SearchIndexRepository],
  [SearchIndexService, 1, PipelineSearchSourceService],
  [SearchIndexService, 2, EmbedderClient],
  [PipelineSearchSourceService, 0, SearchSourceRepository],
  [PipelineSearchSourceService, 1, DiscoveryVideoService],
  [OpsDailySummarySchedulerService, 0, OpsEventRepository],
]

/** CLI(settings:summary-model)의 PipelineSettingsModule에서만 등록되는 클래스 주입 */
const SETTINGS_CLASS_INJECTIONS: readonly ClassInjection[] = [
  [PipelineSettingsService, 0, PipelineSettingsRepository],
]

describeInjections('AppModule', [AppModule], CLASS_INJECTIONS)
// 컴파일만 한다(onApplicationBootstrap 미호출 → relay·reconciler 미시작, Redis 미연결)
describeInjections('JobsAppModule', [JobsAppModule], JOBS_CLASS_INJECTIONS, {
  REDIS_URL: 'redis://127.0.0.1:1',
  EMBEDDER_URL: 'http://127.0.0.1:1',
})
describeInjections(
  'PipelineSettingsModule(CLI settings:summary-model)',
  [DatabaseModule, PipelineSettingsModule],
  SETTINGS_CLASS_INJECTIONS,
)

/** 실제 모듈을 조립해, 각 소비자 인스턴스가 같은 provider 인스턴스를 주입받았는지 본다 */
function describeInjections(
  name: string,
  imports: NonNullable<ModuleMetadata['imports']>,
  injections: readonly ClassInjection[],
  env: Record<string, string> = {},
): void {
  describe(`실제 ${name} 클래스 주입(@Inject 없음)`, () => {
    let moduleRef: TestingModule

    beforeAll(async () => {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
      moduleRef = await Test.createTestingModule({ imports }).compile()
    })

    afterAll(async () => {
      await moduleRef?.close()
      vi.unstubAllEnvs()
    })

    it.each(injections.map((entry) => [toLabel(entry), entry] as const))(
      '같은 provider 인스턴스가 주입된다: %s',
      (_label, [consumer, , dependency]) => {
        const instance = moduleRef.get(consumer, { strict: false })
        expect(Object.values(instance as object)).toContain(
          moduleRef.get(dependency, { strict: false }),
        )
      },
    )
  })
}

function toLabel([consumer, index, dependency]: ClassInjection): string {
  return `${consumer.name}[${index}] ← ${dependency.name}`
}
