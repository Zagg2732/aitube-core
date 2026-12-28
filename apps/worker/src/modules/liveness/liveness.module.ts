import { Module } from '@nestjs/common'
import { WorkerConfigModule } from '../../common/config/worker-config.module.js'
import { LivenessPingClient } from './client/liveness-ping.client.js'
import { LivenessService } from './liveness.service.js'

/** 프로세스 생존 신호: 외부 감시 heartbeat 주소로 주기 호출한다(WORKER_HEARTBEAT_URL이 없으면 끔) */
@Module({
  imports: [WorkerConfigModule],
  providers: [LivenessPingClient, LivenessService],
})
export class LivenessModule {}
