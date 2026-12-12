// 큐 소비(JobConsumerService)의 claim granted 로그: 시작 한 줄(영상·종류·세대·lease epoch)과 끝 로그의 총 소요 시간.
// claim 결과별 ACK·미룸은 큐 시험(test/queue)이 실제 Redis로 확인한다.
import { type ClaimGranted, transcribeJobKey } from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WORKER_CONFIG } from '../../../src/common/config/worker-config.module.js'
import { JobApiClient } from '../../../src/modules/job/client/job-api.client.js'
import {
  type DispatchHandler,
  JobQueueConsumer,
} from '../../../src/modules/job/client/job-queue.client.js'
import { JobModule } from '../../../src/modules/job/job.module.js'
import {
  JOB_RUNNER,
  JobConsumerService,
  type JobRunOutcome,
} from '../../../src/modules/job/job.service.js'

const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'
const transcribeParams = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }
const lease: ClaimGranted = {
  jobKey: transcribeJobKey(transcribeParams),
  generation: 2,
  leaseEpoch: 7,
  leaseToken: LEASE_TOKEN,
  leaseExpiresAt: '2026-12-11T00:01:00.000Z',
  deadlineAt: '2026-12-11T01:00:00.000Z',
  videoId: transcribeParams.videoId,
  kind: 'transcribe',
  params: transcribeParams,
}
/** 끝 로그의 소요 시간 표기(초, 소수 첫째 자리) */
const ELAPSED_PATTERN = /소요 \d+\.\ds/

afterEach(() => {
  vi.restoreAllMocks()
})

describe('큐 소비: claim granted 시작·끝 로그', () => {
  it.each<[JobRunOutcome, string]>([
    ['completed', '실행 완료'],
    ['failed', '영구 실패 기록'],
  ])(
    '실행 결과 %s면 시작 한 줄과 소요 시간이 붙은 끝 한 줄을 정보 로그로 남긴다',
    async (outcome, endText) => {
      const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
      await runGrantedJob(outcome)

      // Nest 모듈 초기화 로그도 같은 Logger로 나오므로 이 잡의 라벨이 있는 줄만 본다
      const lines = log.mock.calls
        .map(([message]) => String(message))
        .filter((message) => message.includes(`job=${lease.jobKey} g2`))
      expect(lines).toHaveLength(2)
      const [start, end] = lines
      for (const field of [`video=${lease.videoId}`, 'kind=transcribe', 'epoch=7']) {
        expect(start).toContain(field)
      }
      expect(end).toContain(endText)
      expect(end).toMatch(ELAPSED_PATTERN)
    },
  )

  it('시작·끝 정보 로그에 lease 토큰을 싣지 않는다', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
    await runGrantedJob('completed')
    expect(log.mock.calls.map(([message]) => String(message)).join('\n')).not.toContain(LEASE_TOKEN)
  })
})

/** claim granted인 잡 하나를 소비 처리 함수로 처리하고 ACK인지 확인한다 */
async function runGrantedJob(outcome: JobRunOutcome): Promise<void> {
  const handler = await startConsumer(outcome)
  await expect(
    handler({ jobKey: lease.jobKey, generation: lease.generation }, new AbortController().signal),
  ).resolves.toEqual({ action: 'ack' })
}

/** 실제 JobModule로 소비 서비스를 조립하고 큐 소비 시작(onApplicationBootstrap)이 넘긴 처리 함수를 돌려준다 */
async function startConsumer(outcome: JobRunOutcome): Promise<DispatchHandler> {
  let handler: DispatchHandler | undefined
  const moduleRef = await Test.createTestingModule({ imports: [JobModule] })
    .overrideProvider(WORKER_CONFIG)
    .useValue({ queue: { retryDelayMs: 1000 } })
    .overrideProvider(JobQueueConsumer)
    .useValue({
      start: (received: DispatchHandler) => {
        handler = received
      },
      close: async () => {},
    })
    .overrideProvider(JobApiClient)
    .useValue({ claim: async () => ({ outcome: 'granted', lease }) })
    .overrideProvider(JOB_RUNNER)
    .useValue({ run: async () => outcome })
    .compile()
  moduleRef.get(JobConsumerService).onApplicationBootstrap()
  return handler as DispatchHandler
}
