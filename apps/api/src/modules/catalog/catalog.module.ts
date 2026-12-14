import { Module } from '@nestjs/common'
import { PipelineSummaryModule } from '../pipeline/pipeline.module.js'
import { CatalogController } from './catalog.controller.js'
import { CatalogService } from './catalog.service.js'

/**
 * 공개 카탈로그(ROLE=api): 일반 사용자에게 보이는 무인증 진입점. 영상별 대표 요약은 pipeline의 PipelineSummaryModule로 읽는다
 * (수집 영상 정보도 그 결과에 붙어 온다. catalog는 discovery를 import하지 않는다, B-2). 아직 자기 스키마는 없다
 */
@Module({
  imports: [PipelineSummaryModule],
  controllers: [CatalogController],
  providers: [CatalogService],
})
export class CatalogModule {}
