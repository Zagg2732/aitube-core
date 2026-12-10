// PipelineReconcilerService(고아 잡 reconciler 루프) 단위 테스트. 실제 PipelineRelayModule 배선에서 리포지토리와 큐 포트만 가짜로 바꾼다.
// DB·Redis에 접속하지 않는다. 도메인에 없는 흐름 결정(Redis 조회 실패면 그 주기를 쓰지 않고 건너뜀)만 본다.
// 판정 분기는 test/unit/pipeline/reconcile.test.ts, 조건부 UPDATE는 test/db/pipeline-reconcile.db.test.ts, 실제 BullMQ는 pipeline-reconcile.queue.test.ts.
import type { LoggerService } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  JOB_QUEUE,
  JobQueueError,
  type JobQueuePort,
} from '../../../src/modules/pipeline/client/job-queue.client.js'
import { PipelineRelayModule } from '../../../src/modules/pipeline/pipeline.module.js'
import { PipelineReconcilerService } from '../../../src/modules/pipeline/pipeline.service.js'
import { PipelineRepository } from '../../../src/modules/pipeline/repository/pipeline.repository.js'

const candidates = [
  { jobKey: 'transcribe-Synth_vid-1-large-v3', generation: 1 },
  { jobKey: 'transcribe-Synth_vid-2-large-v3', generation: 1 },
]
const listOrphanCandidates = vi.fn<PipelineRepository['listOrphanCandidates']>()
const requeueOrphanJob = vi.fn<PipelineRepository['requeueOrphanJob']>()
const failOrphanJob = vi.fn<PipelineRepository['failOrphanJob']>()
const findDispatchJobState = vi.fn<JobQueuePort['findDispatchJobState']>()
const logs: string[] = []
const logger: LoggerService = {
  log: (message) => logs.push(String(message)),
  error: (message) => logs.push(String(message)),
  warn: (message) => logs.push(String(message)),
}
let moduleRef: TestingModule | undefined

afterEach(async () => {
  await moduleRef?.close()
  moduleRef = undefined
  vi.unstubAllEnvs()
  vi.resetAllMocks()
  logs.length = 0
})

describe('reconciler 루프(PipelineReconcilerService)', () => {
  it('Redis 조회가 실패하면 그 주기는 아무것도 쓰지 않고 건너뛰며, 루프는 살아서 다음 주기에 다시 돈다(로그에 접속 정보 없음)', async () => {
    listOrphanCandidates.mockResolvedValue(candidates)
    findDispatchJobState
      .mockResolvedValueOnce(null) // 첫 후보는 고아
      .mockRejectedValueOnce(new JobQueueError('큐 조회 시간 초과'))
      .mockResolvedValue('waiting')
    requeueOrphanJob.mockResolvedValue(2)

    const reconciler = await startReconciler()
    await vi.waitFor(() => expect(listOrphanCandidates).toHaveBeenCalledTimes(2), {
      timeout: 5000,
      interval: 10,
    })
    // 실패 전 고아 1건만 복구했고, 실패한 후보는 판정·쓰기 없이 건너뛰었다
    expect(requeueOrphanJob).toHaveBeenCalledTimes(1)
    expect(requeueOrphanJob.mock.calls[0][0]).toEqual(candidates[0])
    expect(failOrphanJob).not.toHaveBeenCalled()
    expect(reconciler.running).toBe(true)
    const joined = logs.join('\n')
    expect(joined).toContain('reconciler 주기 건너뜀: 큐 조회 시간 초과')
    expect(joined).not.toContain('synthetic-secret')
  })
})

async function startReconciler(): Promise<PipelineReconcilerService> {
  vi.stubEnv('REDIS_URL', 'redis://:synthetic-secret@127.0.0.1:1/0')
  vi.stubEnv('RELAY_INTERVAL_MS', '60000')
  vi.stubEnv('RECONCILE_INTERVAL_MS', '1000')
  moduleRef = await Test.createTestingModule({ imports: [PipelineRelayModule] })
    .overrideProvider(PipelineRepository)
    .useValue({
      relayPendingOutbox: async () => 0,
      listOrphanCandidates,
      requeueOrphanJob,
      failOrphanJob,
    })
    .overrideProvider(JOB_QUEUE)
    .useValue({ publish: async () => {}, findDispatchJobState })
    .compile()
  moduleRef.useLogger(logger)
  await moduleRef.init() // onApplicationBootstrap: 루프 시작
  return moduleRef.get(PipelineReconcilerService)
}
