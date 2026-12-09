import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { BullMqJobQueue, JOB_QUEUE } from './client/job-queue.client.js'
import { PipelineController } from './pipeline.controller.js'
import { PipelineRelayService, PipelineService } from './pipeline.service.js'
import { PipelineRepository } from './repository/pipeline.repository.js'

/**
 * api 역할: 잡 제출 HTTP. 큐(Redis)를 쓰지 않는다.
 * DB 토큰은 전역 DatabaseModule이, 관리자 세션 검증기는 전역 AdminAuthModule이 제공한다.
 */
@Module({
  controllers: [PipelineController],
  providers: [PipelineService, PipelineRepository],
})
export class PipelineModule {}

/**
 * jobs 역할: outbox → BullMQ relay. HTTP 없음. Redis·relay 설정은 이 모듈이 만들어질 때만 읽는다.
 */
@Module({
  imports: [ApiConfigModule.forFeature('redis', 'relay')],
  providers: [
    PipelineRepository,
    PipelineRelayService,
    { provide: JOB_QUEUE, useClass: BullMqJobQueue },
  ],
})
export class PipelineRelayModule {}
