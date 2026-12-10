import { Module } from '@nestjs/common'
import { WorkerConfigModule } from '../../common/config/worker-config.module.js'
import { JobApiClient } from './client/job-api.client.js'
import { JobQueueConsumer } from './client/job-queue.client.js'
import { JOB_RUNNER, JobConsumerService, UnimplementedJobRunner } from './job.service.js'

/**
 * 잡 실행: fresh 큐에서 잡을 받아 api 내부 API(claim)로 lease를 받고, 결과에 따라 ACK하거나 미룬다.
 * 실행기(JOB_RUNNER)는 16d·16e 전까지 미구현 기본값이다.
 */
@Module({
  imports: [WorkerConfigModule],
  providers: [
    JobApiClient,
    JobQueueConsumer,
    JobConsumerService,
    { provide: JOB_RUNNER, useClass: UnimplementedJobRunner },
  ],
  exports: [JobConsumerService],
})
export class JobModule {}
