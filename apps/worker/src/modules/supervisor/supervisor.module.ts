import { Module } from '@nestjs/common'
import { WorkerConfigModule } from '../../common/config/worker-config.module.js'
import { SupervisorService } from './supervisor.service.js'

/** 워커 감독 프로세스: 설정을 받아 생명주기(기동·종료)를 맡는다 */
@Module({
  imports: [WorkerConfigModule],
  providers: [SupervisorService],
  exports: [SupervisorService],
})
export class SupervisorModule {}
