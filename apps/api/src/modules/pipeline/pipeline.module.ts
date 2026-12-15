import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { DiscoveryCollectionModule, DiscoveryVideoModule } from '../discovery/discovery.module.js'
import { BullMqJobQueue, JOB_QUEUE } from './client/job-queue.client.js'
import { LEASE_CLOCK, systemClock } from './domain/lease.js'
import {
  PipelineApprovedChannelController,
  PipelineController,
  PipelineInternalController,
} from './pipeline.controller.js'
import {
  PipelineChannelCollectionService,
  PipelineCollectionSchedulerService,
  PipelineCompletionService,
  PipelineFailureService,
  PipelineLeaseService,
  PipelineReconcilerService,
  PipelineRelayService,
  PipelineService,
  PipelineSettingsService,
  PipelineSummaryService,
  PipelineWorkerService,
} from './pipeline.service.js'
import { CollectionJobRepository } from './repository/collection-job.repository.js'
import { JobCompletionRepository } from './repository/job-completion.repository.js'
import { LatestSummaryRepository } from './repository/latest-summary.repository.js'
import { PipelineRepository } from './repository/pipeline.repository.js'
import { PipelineSettingsRepository } from './repository/pipeline-settings.repository.js'

/** 판정 시각: api 프로세스 시스템 시계(시험에서 overrideProvider로 바꾼다) */
const clockProvider = { provide: LEASE_CLOCK, useValue: systemClock }

/**
 * api 역할: 잡 제출·승인 채널 목록 HTTP(관리자)와 워커 내부 API(claim·heartbeat·complete·fail, 워커 토큰). 큐(Redis)를 쓰지 않는다.
 * summarize claim의 실행 입력 제목과 승인 채널 목록은 discovery의 DiscoveryVideoModule(DiscoveryVideoService)로 읽는다.
 * DB 토큰은 전역 DatabaseModule이, 관리자 세션 검증기는 전역 AdminAuthModule이 제공한다. lease 설정은 이 모듈이 만들어질 때 읽는다.
 */
@Module({
  imports: [ApiConfigModule.forFeature('lease'), DiscoveryVideoModule],
  controllers: [PipelineController, PipelineApprovedChannelController, PipelineInternalController],
  providers: [
    PipelineService,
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

/**
 * 공개 카탈로그(CatalogModule)가 읽는 영상별 대표 요약(PipelineSummaryService)만. HTTP·lease 설정·큐 없음.
 * 수집 영상 정보는 DiscoveryVideoModule로 붙인다(catalog는 discovery를 직접 import하지 않는다, B-2)
 */
@Module({
  imports: [DiscoveryVideoModule],
  providers: [PipelineSummaryService, LatestSummaryRepository],
  exports: [PipelineSummaryService],
})
export class PipelineSummaryModule {}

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

/**
 * 채널 수집 기능(PipelineChannelCollectionService.collectChannel): 승인 예약 실행기와 관리자 수동 수집(api 역할)이 같은 기능을
 * 부르도록 루프 없이 기능만 공개한다. 영상 고르기·수집 기록은 discovery의 DiscoveryCollectionModule(YouTube 키·Mongo 원본 로그)이,
 * 잡 생성·취소는 CollectionJobRepository가 한다(outbox 행만, 큐 없음). 기준 시각은 api lease 판정과 같은 서버 시계다
 */
@Module({
  imports: [DiscoveryCollectionModule],
  providers: [PipelineChannelCollectionService, CollectionJobRepository, clockProvider],
  exports: [
    PipelineChannelCollectionService,
    CollectionJobRepository,
    DiscoveryCollectionModule,
    clockProvider,
  ],
})
export class PipelineChannelCollectionModule {}

/** jobs 역할: 승인 5분 예약 실행기(시각이 되면 채널 수집 기능을 부른다)와 승인 취소 시 대기 잡 취소 */
@Module({
  imports: [PipelineChannelCollectionModule],
  providers: [PipelineCollectionSchedulerService],
})
export class PipelineCollectionSchedulerModule {}
