import { Module } from '@nestjs/common'
import { WorkerConfigModule } from '../../common/config/worker-config.module.js'
import { DownloadSlotClient } from './client/download-slot.client.js'
import { JobApiClient } from './client/job-api.client.js'
import {
  ChildProcessJobRunner,
  DEFAULT_JOB_CHILD_ENTRY,
  JOB_CHILD_ENTRY,
} from './client/job-process.client.js'
import { JobQueueConsumer } from './client/job-queue.client.js'
import { JOB_RUNNER, JobConsumerService } from './job.service.js'

/**
 * 잡 실행: fresh 큐에서 잡을 받아 api 내부 API(claim)로 lease를 받고, 결과에 따라 ACK하거나 미룬다.
 * 실행기(JOB_RUNNER)는 잡마다 자식 프로세스를 띄워 감독하고, 자식의 결과를 complete로 제출한다.
 * 자식의 yt-dlp 호출은 워커 전체 다운로드 슬롯(DownloadSlotClient, Redis) 안에서만 돈다.
 */
@Module({
  imports: [WorkerConfigModule],
  providers: [
    JobApiClient,
    DownloadSlotClient,
    JobQueueConsumer,
    JobConsumerService,
    { provide: JOB_CHILD_ENTRY, useValue: DEFAULT_JOB_CHILD_ENTRY },
    { provide: JOB_RUNNER, useClass: ChildProcessJobRunner },
  ],
  exports: [JobConsumerService],
})
export class JobModule {}
