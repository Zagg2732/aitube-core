import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import {
  DiscoveryCollectionModule,
  DiscoveryCollectionReportModule,
  DiscoveryVideoModule,
} from '../discovery/discovery.module.js'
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
  PipelineDailyReportService,
  PipelineFailureService,
  PipelineJobListService,
  PipelineLeaseService,
  PipelinePeriodicCollectionService,
  PipelineReconcilerService,
  PipelineRelayService,
  PipelineSearchSourceService,
  PipelineService,
  PipelineSettingsService,
  PipelineSummaryService,
  PipelineWorkerService,
} from './pipeline.service.js'
import { CollectionJobRepository } from './repository/collection-job.repository.js'
import { DailyReportRepository } from './repository/daily-report.repository.js'
import { JobCompletionRepository } from './repository/job-completion.repository.js'
import { JobListRepository } from './repository/job-list.repository.js'
import { LatestSummaryRepository } from './repository/latest-summary.repository.js'
import { PipelineRepository } from './repository/pipeline.repository.js'
import { PipelineSettingsRepository } from './repository/pipeline-settings.repository.js'
import { SearchSourceRepository } from './repository/search-source.repository.js'
import { SummarizedVideoClassificationRepository } from './repository/summarized-video-classification.repository.js'

/** 판정 시각: api 프로세스 시스템 시계(시험에서 overrideProvider로 바꾼다) */
const clockProvider = { provide: LEASE_CLOCK, useValue: systemClock }

/**
 * 관리자 수동 수집과 승인 예약 실행기가 공유하는 채널 수집 기능. 잡은 outbox에만 기록한다.
 */
@Module({
  imports: [DiscoveryCollectionModule, DiscoveryVideoModule],
  providers: [PipelineChannelCollectionService, CollectionJobRepository, clockProvider],
  exports: [
    PipelineChannelCollectionService,
    CollectionJobRepository,
    DiscoveryCollectionModule,
    clockProvider,
  ],
})
export class PipelineChannelCollectionModule {}

/**
 * 카탈로그(CatalogModule)가 읽는 영상별 요약과 모델 분류(PipelineSummaryService). HTTP·lease 설정·큐 없음.
 * 수집 영상 정보는 DiscoveryVideoModule로 붙인다(catalog는 discovery를 직접 import하지 않는다, B-2)
 */
@Module({
  imports: [DiscoveryVideoModule],
  providers: [
    PipelineSummaryService,
    LatestSummaryRepository,
    SummarizedVideoClassificationRepository,
  ],
  exports: [PipelineSummaryService],
})
export class PipelineSummaryModule {}

/** 카탈로그(CatalogModule)가 조립하는 관리자 잡 목록의 후보·행(PipelineJobListService). HTTP·lease 설정·큐 없음 */
@Module({
  imports: [DiscoveryVideoModule],
  providers: [PipelineJobListService, JobListRepository],
  exports: [PipelineJobListService],
})
export class PipelineJobListModule {}

/** 검색 색인(SearchIndexModule)이 읽는 영상별 전사·요약 리비전과 제목(PipelineSearchSourceService). HTTP·lease 설정·큐 없음 */
@Module({
  imports: [DiscoveryVideoModule],
  providers: [PipelineSearchSourceService, SearchSourceRepository],
  exports: [PipelineSearchSourceService],
})
export class PipelineSearchSourceModule {}

/** 일일 요약(ops OpsModule)이 읽는 회차 판정·처리 집계(PipelineDailyReportService). HTTP·lease 설정·큐 없음 */
@Module({
  imports: [DiscoveryCollectionReportModule],
  providers: [PipelineDailyReportService, DailyReportRepository],
  exports: [PipelineDailyReportService],
})
export class PipelineDailyReportModule {}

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
 * api 역할: 잡 제출·승인 채널 목록 및 수동 수집(관리자)과 워커 내부 API. 큐(Redis)를 쓰지 않는다.
 * summarize claim의 실행 입력 제목과 승인 채널 목록은 DiscoveryVideoService로 읽는다.
 * DB와 관리자 세션 검증은 각 전역 모듈이 제공한다. lease 설정은 이 모듈이 만들어질 때 읽는다.
 */
@Module({
  imports: [
    ApiConfigModule.forFeature('lease'),
    DiscoveryVideoModule,
    PipelineChannelCollectionModule,
  ],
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
 * jobs 역할: 승인 5분 예약 실행기(시각이 되면 채널 수집 기능을 부른다)와 승인 취소 시 대기 잡 취소,
 * 승인 채널 정기 수집 실행기(Asia/Seoul 하루 6회)
 */
@Module({
  imports: [PipelineChannelCollectionModule],
  providers: [PipelineCollectionSchedulerService, PipelinePeriodicCollectionService],
})
export class PipelineCollectionSchedulerModule {}
