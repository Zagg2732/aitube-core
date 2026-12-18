import { Module } from '@nestjs/common'
import { YouTubeModule } from '../../common/youtube/youtube.module.js'
import { PipelineSummaryModule } from '../pipeline/pipeline.module.js'
import {
  CatalogCategoryController,
  CatalogController,
  CatalogFeaturedVideoController,
} from './catalog.controller.js'
import {
  CatalogCategoryService,
  CatalogService,
  CatalogStatsSchedulerService,
} from './catalog.service.js'
import {
  createVideoStatsClient,
  VIDEO_STATS_CLIENT_FACTORY,
} from './client/youtube-video-stats.client.js'
import { CategoryDecisionRepository } from './repository/category-decision.repository.js'
import { FeaturedVideoRepository } from './repository/featured-video.repository.js'
import { PublicFeedRepository } from './repository/public-feed.repository.js'
import { VideoStatsRepository } from './repository/video-stats.repository.js'

@Module({
  imports: [PipelineSummaryModule],
  controllers: [CatalogController, CatalogFeaturedVideoController, CatalogCategoryController],
  providers: [
    CatalogService,
    CatalogCategoryService,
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
