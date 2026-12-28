import 'reflect-metadata'
import { Module } from '@nestjs/common'
import { createLoggingModule } from './common/logging/logging.module.js'
import { JobModule } from './modules/job/job.module.js'
import { LivenessModule } from './modules/liveness/liveness.module.js'
import { SupervisorModule } from './modules/supervisor/supervisor.module.js'

/** 워커 조립: HTTP 없이 애플리케이션 컨텍스트로 띄운다. 모듈만 등록한다. */
@Module({
  imports: [createLoggingModule(), SupervisorModule, JobModule, LivenessModule],
})
export class WorkerAppModule {}
