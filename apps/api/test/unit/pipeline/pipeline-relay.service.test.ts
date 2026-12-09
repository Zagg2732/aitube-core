// PipelineRelayService(outbox → 큐 relay 루프) 단위 테스트. 실제 PipelineRelayModule 배선에서 리포지토리와 큐 포트만 가짜로 바꾼다.
// DB·Redis에 접속하지 않는다. 실제 PG 트랜잭션·BullMQ 동작은 test/db/pipeline-relay.queue.test.ts(npm run verify:13).
import type { DispatchPayload } from '@aitube/job-contracts'
import type { LoggerService } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DbWriteError } from '../../../src/common/database/db-write.js'
import {
  JOB_QUEUE,
  JobQueueError,
  type JobQueuePort,
} from '../../../src/modules/pipeline/client/job-queue.client.js'
import { PipelineRelayModule } from '../../../src/modules/pipeline/pipeline.module.js'
import {
  PipelineRelayService,
  relayFailureMessage,
} from '../../../src/modules/pipeline/pipeline.service.js'
import { PipelineRepository } from '../../../src/modules/pipeline/repository/pipeline.repository.js'

type Publish = (payload: DispatchPayload) => Promise<void>
const relayPendingOutbox = vi.fn<(limit: number, publish: Publish) => Promise<number>>()
const publish = vi.fn<JobQueuePort['publish']>()
const logs: string[] = []
const logger: LoggerService = {
  log: (message) => logs.push(String(message)),
  error: (message) => logs.push(String(message)),
  warn: (message) => logs.push(String(message)),
}
let moduleRef: TestingModule | undefined

async function startRelay(env: Record<string, string> = {}): Promise<PipelineRelayService> {
  vi.stubEnv('REDIS_URL', 'redis://:synthetic-secret@127.0.0.1:1/0')
  vi.stubEnv('RELAY_INTERVAL_MS', '100')
  vi.stubEnv('RELAY_BATCH_SIZE', '2')
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  moduleRef = await Test.createTestingModule({ imports: [PipelineRelayModule] })
    .overrideProvider(PipelineRepository)
    .useValue({ relayPendingOutbox })
    .overrideProvider(JOB_QUEUE)
    .useValue({ publish })
    .compile()
  moduleRef.useLogger(logger)
  await moduleRef.init() // onApplicationBootstrap: 루프 시작
  return moduleRef.get(PipelineRelayService)
}

const waitFor = (check: () => boolean, timeoutMs = 2000) =>
  vi.waitFor(() => expect(check()).toBe(true), { timeout: timeoutMs, interval: 10 })

beforeEach(() => {
  relayPendingOutbox.mockReset()
  publish.mockReset()
  logs.length = 0
})

afterEach(async () => {
  await moduleRef?.close()
  moduleRef = undefined
  vi.unstubAllEnvs()
})

describe('outbox relay 루프(PipelineRelayService)', () => {
  it('부팅하면 배치 크기만큼 리포지토리에 요청하고, 각 행을 큐 포트로 발행한다', async () => {
    const payload = { jobKey: 'transcribe-Synth_vid-1-large-v3', generation: 1 }
    relayPendingOutbox.mockImplementationOnce(async (_limit, send) => {
      await send(payload)
      return 1
    })
    relayPendingOutbox.mockResolvedValue(0)
    const relay = await startRelay()
    await waitFor(() => publish.mock.calls.length === 1)
    expect(relayPendingOutbox.mock.calls[0][0]).toBe(2)
    expect(publish).toHaveBeenCalledExactlyOnceWith(payload)
    expect(relay.running).toBe(true)
  })

  it('배치가 가득 차면 주기를 기다리지 않고 바로 다음 배치를 돈다(밀린 행 소진)', async () => {
    relayPendingOutbox.mockResolvedValueOnce(2).mockResolvedValueOnce(2).mockResolvedValue(1)
    await startRelay({ RELAY_INTERVAL_MS: '60000' })
    await waitFor(() => relayPendingOutbox.mock.calls.length === 3)
    // 마지막 배치가 덜 찼으므로 60초 주기를 기다린다
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(relayPendingOutbox).toHaveBeenCalledTimes(3)
  })

  it('배치가 실패해도 프로세스·루프는 살아 있고 다음 주기에 다시 시도하며, 로그에는 정제된 메시지만 남는다', async () => {
    relayPendingOutbox
      .mockRejectedValueOnce(new JobQueueError('큐 발행 실패(코드 ECONNREFUSED)'))
      .mockRejectedValueOnce(
        new Error('connect ECONNREFUSED redis://:synthetic-secret@127.0.0.1:1'),
      )
      .mockResolvedValue(0)
    const relay = await startRelay()
    await waitFor(() => relayPendingOutbox.mock.calls.length >= 3)
    expect(relay.running).toBe(true)
    expect(logs).toContain(
      'outbox relay 실패: 큐 발행 실패(코드 ECONNREFUSED). 다음 주기에 다시 시도합니다.',
    )
    expect(logs).toContain('outbox relay 실패: 알 수 없는 오류. 다음 주기에 다시 시도합니다.')
    expect(logs.join('\n')).not.toContain('synthetic-secret')
  })

  it('종료하면 진행 중인 배치가 끝날 때까지 기다리고 그 뒤로는 배치를 돌지 않는다', async () => {
    let finish: (count: number) => void = () => {}
    relayPendingOutbox.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          finish = resolve
        }),
    )
    relayPendingOutbox.mockResolvedValue(0)
    const relay = await startRelay()
    await waitFor(() => relayPendingOutbox.mock.calls.length === 1)

    let closed = false
    const closing = moduleRef?.close().then(() => {
      closed = true
    })
    moduleRef = undefined
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(closed).toBe(false) // 진행 중인 배치를 기다린다
    finish(0)
    await closing
    expect(relay.running).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(relayPendingOutbox).toHaveBeenCalledTimes(1)
  })
})

describe('relay 실패 메시지 정제', () => {
  it('큐·DB 계층이 정제한 메시지만 쓰고 그 밖의 오류 내용은 싣지 않는다', () => {
    expect(relayFailureMessage(new JobQueueError('큐 발행 시간 초과'))).toBe('큐 발행 시간 초과')
    expect(relayFailureMessage(new DbWriteError('dispatch_outbox', '발행 기록', '40001'))).toBe(
      'Postgres dispatch_outbox 발행 기록 실패(코드 40001)',
    )
    expect(relayFailureMessage(new Error('redis://:synthetic-secret@h.invalid'))).toBe(
      '알 수 없는 오류',
    )
  })
})
