import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { CatalogPublicVideoModule } from '../catalog/catalog.module.js'
import { PipelineSearchSourceModule, PipelineSummaryModule } from '../pipeline/pipeline.module.js'
import { EmbedderClient } from './client/embedder.client.js'
import { SearchRepository } from './repository/search.repository.js'
import { SearchIndexRepository } from './repository/search-index.repository.js'
import { SearchController } from './search.controller.js'
import {
  SearchIndexSchedulerService,
  SearchIndexService,
  SearchService,
  SearchTermsBackfillService,
} from './search.service.js'

/**
 * ROLE=api: 공개 검색 GET /search. embedder 설정은 이 모듈이 만들어질 때 읽는다(EMBEDDER_URL이 없으면 기동 실패,
 * embedder 장애는 요청마다 글자 검색으로 대신한다)
 */
@Module({
  imports: [
    ApiConfigModule.forFeature('embedder', 'queryConcurrency'),
    CatalogPublicVideoModule,
    PipelineSummaryModule,
  ],
  controllers: [SearchController],
  providers: [SearchService, SearchRepository, EmbedderClient],
})
export class SearchModule {}

/** 검색 색인(CLI search:reindex·search:reindex-video와 jobs 실행기가 공유). embedder 설정은 이 모듈이 만들어질 때 읽는다 */
@Module({
  imports: [ApiConfigModule.forFeature('embedder'), PipelineSearchSourceModule],
  providers: [SearchIndexService, SearchIndexRepository, EmbedderClient],
  exports: [SearchIndexService],
})
export class SearchIndexModule {}

/** jobs 역할: 검색 색인 대조 실행기(1분 주기, 백필 포함) */
@Module({
  imports: [SearchIndexModule],
  providers: [SearchIndexSchedulerService],
})
export class SearchIndexSchedulerModule {}

/** CLI search:backfill-terms: 저장된 청크 글로 글자 검색 낱말을 채운다(DB만, embedder 설정 불필요) */
@Module({
  providers: [SearchTermsBackfillService, SearchIndexRepository],
  exports: [SearchTermsBackfillService],
})
export class SearchTermsBackfillModule {}
