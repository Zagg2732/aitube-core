// 잡 실행기(ChildProcessJobRunner): 실제 자식 프로세스(fixture, 손자 하나를 띄운다)로 종료 결과,
// deadline 초과 시 프로세스 그룹 종료(SIGTERM, 무시하면 SIGKILL), 실행 중 heartbeat를 확인한다.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { type ClaimGranted, transcribeJobKey } from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WORKER_CONFIG } from '../../../src/common/config/worker-config.module.js'
import { JobApiClient } from '../../../src/modules/job/client/job-api.client.js'
import {
  JOB_CHILD_ENTRY,
  TERMINATE_GRACE_MS,
} from '../../../src/modules/job/client/job-process.client.js'
import { JobModule } from '../../../src/modules/job/job.module.js'
import { JOB_RUNNER, type JobRunner } from '../../../src/modules/job/job.service.js'
import { makeTempDir, removeTempDir } from '../../support/worker-env.js'

type FixtureMode = 'exit-0' | 'exit-1' | 'hang' | 'ignore-sigterm'

const FIXTURE = path.resolve(import.meta.dirname, '../../fixtures/job-child.fixture.mjs')
const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'
/** 자식이 손자를 띄우고 pid 파일을 쓸 시간을 둔 deadline */
const DEADLINE_MS = 1500
const FAR_MS = 60 * 60_000
const GONE_TIMEOUT_MS = 3000
const POLL_INTERVAL_MS = 50

const transcribeParams = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }

let dir: string
let heartbeat: ReturnType<typeof vi.fn<JobApiClient['heartbeat']>>
let runner: JobRunner

beforeEach(async () => {
  dir = makeTempDir()
  vi.stubEnv('JOB_FIXTURE_PID_FILE', path.join(dir, 'pids'))
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  heartbeat = vi.fn<JobApiClient['heartbeat']>()
  const moduleRef = await Test.createTestingModule({ imports: [JobModule] })
    .overrideProvider(WORKER_CONFIG)
    .useValue({})
    .overrideProvider(JobApiClient)
    .useValue({ heartbeat })
    .overrideProvider(JOB_CHILD_ENTRY)
    .useValue(FIXTURE)
    .compile()
  runner = moduleRef.get(JOB_RUNNER)
})

afterEach(() => {
  // 실패한 시험이 프로세스를 남기지 않게 한다
  for (const pid of readFixturePids()) killQuietly(pid)
  removeTempDir(dir)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('잡 실행기: 자식 프로세스 감독', () => {
  it('자식이 코드 0으로 끝나면 정상 반환하고 손자도 남기지 않는다', async () => {
    useFixture('exit-0')
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).resolves.toBeUndefined()
    await expectAllGone()
  })

  it('자식이 0이 아닌 코드로 끝나면 오류를 던지고 남은 손자를 끝낸다', async () => {
    useFixture('exit-1')
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).rejects.toThrow('코드 1')
    await expectAllGone()
  })

  it.each<[string, FixtureMode, number]>([
    ['SIGTERM으로', 'hang', 0],
    ['SIGTERM을 무시하면 유예 뒤 SIGKILL로', 'ignore-sigterm', TERMINATE_GRACE_MS],
  ])(
    'deadline을 넘기면 %s 자식과 손자를 모두 끝내고 오류를 던진다',
    async (_name, mode, graceMs) => {
      useFixture(mode)
      const startedAt = Date.now()
      await expect(
        runner.run(createLease(FAR_MS, DEADLINE_MS), new AbortController().signal),
      ).rejects.toThrow('deadline')
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(DEADLINE_MS + graceMs)
      await expectAllGone()
    },
    TERMINATE_GRACE_MS + 10_000,
  )

  it('실행 중에는 lease로 heartbeat를 보내고, heartbeat가 실패해도 자식을 멈추지 않고 경고만 남긴다', async () => {
    useFixture('exit-0')
    heartbeat.mockRejectedValue(new Error('합성 계약 위반'))
    // lease 남은 시간 300ms → 간격 100ms: 자식이 도는 500ms 동안 heartbeat가 나간다
    const lease = createLease(300, FAR_MS)
    await expect(runner.run(lease, new AbortController().signal)).resolves.toBeUndefined()
    expect(heartbeat).toHaveBeenCalledWith(
      lease.jobKey,
      expect.objectContaining({
        generation: lease.generation,
        leaseEpoch: lease.leaseEpoch,
        leaseToken: LEASE_TOKEN,
      }),
    )
    expect(
      vi
        .mocked(Logger.prototype.warn)
        .mock.calls.some(([message]) => String(message).includes(lease.jobKey)),
    ).toBe(true)
  })
})

function useFixture(mode: FixtureMode): void {
  vi.stubEnv('JOB_FIXTURE_MODE', mode)
}

/** lease 남은 시간·deadline을 지금 기준 ms로 둔 claim 응답 */
function createLease(leaseMs: number, deadlineMs: number): ClaimGranted {
  return {
    jobKey: transcribeJobKey(transcribeParams),
    generation: 2,
    leaseEpoch: 3,
    leaseToken: LEASE_TOKEN,
    leaseExpiresAt: new Date(Date.now() + leaseMs).toISOString(),
    deadlineAt: new Date(Date.now() + deadlineMs).toISOString(),
    kind: 'transcribe',
    videoId: transcribeParams.videoId,
    params: transcribeParams,
  }
}

/** fixture가 쓴 자식·손자 pid(아직 쓰지 않았으면 빈 배열) */
function readFixturePids(): number[] {
  try {
    return readFileSync(path.join(dir, 'pids'), 'utf8').split(' ').map(Number)
  } catch {
    return []
  }
}

/** 자식·손자가 모두 사라질 때까지 기다린다(고아가 된 손자는 init이 거둘 때까지 잠시 남는다) */
async function expectAllGone(): Promise<void> {
  const pids = readFixturePids()
  expect(pids).toHaveLength(2)
  const deadline = Date.now() + GONE_TIMEOUT_MS
  while (pids.some(isAlive) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  expect(pids.filter(isAlive)).toEqual([])
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function killQuietly(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // 이미 끝났다
  }
}
