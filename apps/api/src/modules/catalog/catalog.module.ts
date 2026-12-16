import { Module } from '@nestjs/common'
import { PipelineSummaryModule } from '../pipeline/pipeline.module.js'
import { CatalogController, CatalogFeaturedVideoController } from './catalog.controller.js'
import { CatalogService } from './catalog.service.js'
import { FeaturedVideoRepository } from './repository/featured-video.repository.js'

@Module({
  imports: [PipelineSummaryModule],
  controllers: [CatalogController, CatalogFeaturedVideoController],
  providers: [CatalogService, FeaturedVideoRepository],
})
export class CatalogModule {}
