import { Module } from '@nestjs/common'
import { YouTubeModule } from '../../common/youtube/youtube.module.js'
import { PipelineJobListModule, PipelineSummaryModule } from '../pipeline/pipeline.module.js'
import {
  AdminJobListController,
  CatalogCategoryController,
  CatalogController,
  CatalogFeaturedVideoController,
} from './catalog.controller.js'
import {
  AdminJobListService,
  CatalogCategoryService,
  CatalogPublicVideoService,
  CatalogService,
  CatalogStatsSchedulerService,
} from './catalog.service.js'
import {
  createVideoStatsClient,
  VIDEO_STATS_CLIENT_FACTORY,
} from './client/youtube-video-stats.client.js'
import { AdminJobListRepository } from './repository/admin-job-list.repository.js'
import { CategoryDecisionRepository } from './repository/category-decision.repository.js'
import { FeaturedVideoRepository } from './repository/featured-video.repository.js'
import { PublicFeedRepository } from './repository/public-feed.repository.js'
import { PublicVideoIdsRepository } from './repository/public-video-ids.repository.js'
import { VideoStatsRepository } from './repository/video-stats.repository.js'

@Module({
  imports: [PipelineSummaryModule, PipelineJobListModule],
  controllers: [
    CatalogController,
    CatalogFeaturedVideoController,
    CatalogCategoryController,
    AdminJobListController,
  ],
  providers: [
    CatalogService,
    CatalogCategoryService,
    AdminJobListService,
    AdminJobListRepository,
    CategoryDecisionRepository,
    FeaturedVideoRepository,
    PublicFeedRepository,
    VideoStatsRepository,
  ],
})
export class CatalogModule {}

@Module({
  imports: [PipelineSummaryModule, YouTubeModule],
  providers: [
    CatalogStatsSchedulerService,
    VideoStatsRepository,
    { provide: VIDEO_STATS_CLIENT_FACTORY, useValue: createVideoStatsClient },
  ],
})
export class CatalogStatsSchedulerModule {}

/** 공개 노출 조건(공개 영상 ID 목록·수). 검색(search)과 운영 일일 요약(ops)이 import한다 */
@Module({
  imports: [PipelineSummaryModule],
  providers: [CatalogPublicVideoService, PublicVideoIdsRepository],
  exports: [CatalogPublicVideoService],
})
export class CatalogPublicVideoModule {}
