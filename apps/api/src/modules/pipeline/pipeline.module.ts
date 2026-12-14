import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { DiscoveryVideoModule } from '../discovery/discovery.module.js'
import { BullMqJobQueue, JOB_QUEUE } from './client/job-queue.client.js'
import { LEASE_CLOCK, systemClock } from './domain/lease.js'
import {
  PipelineController,
  PipelineInternalController,
  PublicVideoController,
} from './pipeline.controller.js'
import {
  PipelineCompletionService,
  PipelineFailureService,
  PipelineLeaseService,
  PipelineReconcilerService,
  PipelineRelayService,
  PipelineService,
  PipelineSettingsService,
  PipelineWorkerService,
  PublicVideoService,
} from './pipeline.service.js'
import { JobCompletionRepository } from './repository/job-completion.repository.js'
import { PipelineRepository } from './repository/pipeline.repository.js'
import { PipelineSettingsRepository } from './repository/pipeline-settings.repository.js'
import { PublicVideoRepository } from './repository/public-video.repository.js'

/** 판정 시각: api 프로세스 시스템 시계(시험에서 overrideProvider로 바꾼다) */
const clockProvider = { provide: LEASE_CLOCK, useValue: systemClock }

/**
 * api 역할: 잡 제출 HTTP(관리자), 워커 내부 API(claim·heartbeat·complete·fail, 워커 토큰), 공개(무인증) 영상 피드·상세.
 * 큐(Redis)를 쓰지 않는다. summarize claim의 실행 입력 제목과 공개 응답의 영상 정보는 discovery의 DiscoveryVideoModule
 * (DiscoveryVideoService)로 읽는다.
 * DB 토큰은 전역 DatabaseModule이, 관리자 세션 검증기는 전역 AdminAuthModule이 제공한다. lease 설정은 이 모듈이 만들어질 때 읽는다.
 */
@Module({
  imports: [ApiConfigModule.forFeature('lease'), DiscoveryVideoModule],
  controllers: [PipelineController, PipelineInternalController, PublicVideoController],
  providers: [
    PipelineService,
    PublicVideoService,
    PublicVideoRepository,
    PipelineLeaseService,
    PipelineWorkerService,
    PipelineCompletionService,
    PipelineFailureService,
    PipelineRepository,
    JobCompletionRepository,
    clockProvider,
  ],
})
export class PipelineModule {}

/** CLI(jobs:failed·jobs:retry): FAILED 잡 조회·재시도만. HTTP·lease 설정·큐 없음(재발행은 outbox 행으로 relay가 한다) */
@Module({
  providers: [PipelineFailureService, PipelineRepository, clockProvider],
  exports: [PipelineFailureService],
})
export class PipelineFailureModule {}

/** CLI(worker:register·worker:revoke): 워커 등록·폐기만. HTTP·lease 설정·큐 없음 */
@Module({
  providers: [PipelineWorkerService, PipelineRepository, clockProvider],
  exports: [PipelineWorkerService],
})
export class PipelineWorkerModule {}

/** CLI(settings:summary-model): pipeline 설정 변경만. HTTP·lease 설정·큐 없음 */
@Module({
  providers: [PipelineSettingsService, PipelineSettingsRepository, clockProvider],
  exports: [PipelineSettingsService],
})
export class PipelineSettingsModule {}

/**
 * jobs 역할: outbox → BullMQ relay와 고아 잡 reconciler(같은 큐 연결). HTTP 없음. Redis·relay·reconcile 설정은 이 모듈이
 * 만들어질 때만 읽는다. reconciler의 기준 시각은 api lease 판정과 같은 서버 시계다.
 */
@Module({
  imports: [ApiConfigModule.forFeature('redis', 'relay', 'reconcile')],
  providers: [
    PipelineRepository,
    PipelineRelayService,
    PipelineReconcilerService,
    { provide: JOB_QUEUE, useClass: BullMqJobQueue },
    clockProvider,
  ],
})
export class PipelineRelayModule {}
