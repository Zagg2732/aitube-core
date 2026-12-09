import { Module } from '@nestjs/common'
import { WorkerConfigModule } from '../../common/config/worker-config.module.js'
import { JobApiClient } from './client/job-api.client.js'

/**
 * 잡 실행: api 내부 API(claim·heartbeat)로 lease를 받고 지킨다. 지금은 클라이언트만 있고 호출하는 곳은 없다
 * (BullMQ 소비·응답별 처리는 16c에서 이 기능에 더한다).
 */
@Module({
  imports: [WorkerConfigModule],
  providers: [JobApiClient],
})
export class JobModule {}
