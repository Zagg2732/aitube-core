import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { OPS_CLOCK, systemClock } from './domain/daily-summary.js'
import { OpsController } from './ops.controller.js'
import { OpsDailySummarySchedulerService, OpsEventDeliveryService } from './ops.service.js'
import { OpsEventRepository } from './repository/ops-event.repository.js'
import { OpsEventDeliveryRepository } from './repository/ops-event-delivery.repository.js'

/** api 역할: 운영 이벤트 claim·ack API(/ops/*, AUTOMATION_API_TOKEN Bearer). 다른 기능은 이 모듈을 import하지 않는다 */
@Module({
  imports: [ApiConfigModule.forFeature('automationAuth')],
  controllers: [OpsController],
  providers: [
    OpsEventDeliveryService,
    OpsEventDeliveryRepository,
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
