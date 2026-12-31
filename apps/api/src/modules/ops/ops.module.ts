import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { CatalogPublicVideoModule } from '../catalog/catalog.module.js'
import { DiscoveryCollectionReportModule } from '../discovery/discovery.module.js'
import { PipelineDailyReportModule } from '../pipeline/pipeline.module.js'
import { OPS_CLOCK, systemClock } from './domain/daily-summary.js'
import { OpsController } from './ops.controller.js'
import {
  OpsDailySummaryReportService,
  OpsDailySummarySchedulerService,
  OpsEventDeliveryService,
} from './ops.service.js'
import { OpsEventRepository } from './repository/ops-event.repository.js'
import { OpsEventDeliveryRepository } from './repository/ops-event-delivery.repository.js'

/**
 * api 역할: 운영 이벤트 claim·ack와 일일 요약 조회 API(/ops/*, AUTOMATION_API_TOKEN Bearer). 요약 숫자는 discovery·pipeline·catalog의
 * Service로 읽는다(ops가 의존 방향 맨 위). 다른 기능은 이 모듈을 import하지 않는다
 */
@Module({
  imports: [
    ApiConfigModule.forFeature('automationAuth'),
    DiscoveryCollectionReportModule,
    PipelineDailyReportModule,
    CatalogPublicVideoModule,
  ],
  controllers: [OpsController],
  providers: [
    OpsEventDeliveryService,
    OpsEventDeliveryRepository,
    OpsDailySummaryReportService,
    OpsEventRepository,
    { provide: OPS_CLOCK, useValue: systemClock },
  ],
})
export class OpsModule {}

/** jobs 역할: 일일 요약 준비 알림 실행기(Asia/Seoul 09·21시 경계, ops.events 원장). HTTP 경로는 없다 */
@Module({
  providers: [
    OpsDailySummarySchedulerService,
    OpsEventRepository,
    { provide: OPS_CLOCK, useValue: systemClock },
  ],
})
export class OpsDailySummarySchedulerModule {}
