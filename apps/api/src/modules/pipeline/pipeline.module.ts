import { Module } from '@nestjs/common'
import { PipelineController } from './pipeline.controller.js'
import { PipelineService } from './pipeline.service.js'
import { PipelineRepository } from './repository/pipeline.repository.js'

// DB 토큰은 전역 DatabaseModule이, 관리자 세션 검증기는 전역 AdminAuthModule이 제공한다
@Module({
  controllers: [PipelineController],
  providers: [PipelineService, PipelineRepository],
})
export class PipelineModule {}
