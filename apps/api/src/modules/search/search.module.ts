import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { PipelineSearchSourceModule } from '../pipeline/pipeline.module.js'
import { EmbedderClient } from './client/embedder.client.js'
import { SearchIndexRepository } from './repository/search-index.repository.js'
import { SearchIndexSchedulerService, SearchIndexService } from './search.service.js'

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
