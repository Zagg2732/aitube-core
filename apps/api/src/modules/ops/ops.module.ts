import { Module } from '@nestjs/common'
import { OPS_CLOCK, systemClock } from './domain/daily-summary.js'
import { OpsDailySummarySchedulerService } from './ops.service.js'
import { OpsEventRepository } from './repository/ops-event.repository.js'

/** jobs 역할: 일일 요약 준비 알림 실행기(Asia/Seoul 09·21시 경계, ops.events 원장). api 역할에는 아무것도 노출하지 않는다 */
@Module({
  providers: [
    OpsDailySummarySchedulerService,
    OpsEventRepository,
    { provide: OPS_CLOCK, useValue: systemClock },
  ],
})
export class OpsDailySummarySchedulerModule {}
