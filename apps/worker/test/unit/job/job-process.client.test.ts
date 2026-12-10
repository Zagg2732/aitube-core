// 잡 실행기(ChildProcessJobRunner): 실제 자식 프로세스로 감독과 결과 제출을 확인한다.
// - 감독: fixture 자식(작업 폴더에 파일을 쓰고 손자 하나를 띄운다)으로 종료 결과, deadline 초과·종료 신호 시 프로세스 그룹 종료
//   (SIGTERM, 무시하면 SIGKILL), 실행 중 heartbeat, 자식 최소 환경, 잡별 작업 폴더(이름·권한·cwd, 처리 뒤 삭제)
// - 제출: 빌드된 기본 진입점(dist job-child.js)의 가짜 실행기 결과 → digest·complete, complete 결과에 따른 반환·오류
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import {
  type ClaimGranted,
  resultDigest,
  summarizeJobKey,
  summaryResultSchema,
  transcribeJobKey,
  transcriptResultSchema,
} from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readWorkerConfig,
  type WorkerChildConfig,
} from '../../../src/common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../src/common/config/worker-config.module.js'
import { JobApiClient } from '../../../src/modules/job/client/job-api.client.js'
import {
  type ChildProcessJobRunner,
  JOB_CHILD_ENTRY,
  TERMINATE_GRACE_MS,
} from '../../../src/modules/job/client/job-process.client.js'
import { JobModule } from '../../../src/modules/job/job.module.js'
import { JOB_RUNNER, type JobRunner } from '../../../src/modules/job/job.service.js'
import { makeTempDir, removeTempDir, validWorkerEnv } from '../../support/worker-env.js'

type FixtureMode = 'exit-0' | 'exit-1' | 'hang' | 'ignore-sigterm'

const FIXTURE = path.resolve(import.meta.dirname, '../../fixtures/job-child.fixture.mjs')
const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'
/** 자식이 손자를 띄우고 pid 파일을 쓸 시간을 둔 deadline */
const DEADLINE_MS = 1500
const FAR_MS = 60 * 60_000
const GONE_TIMEOUT_MS = 3000
const POLL_INTERVAL_MS = 50
/** 부모가 넘기지 않아도 런타임이 자식 환경에 더하는 변수: fork의 IPC 채널, macOS 프로세스 시작 */
const RUNTIME_ENV_NAMES = [
  'NODE_CHANNEL_FD',
  'NODE_CHANNEL_SERIALIZATION_MODE',
  '__CF_USER_TEXT_ENCODING',
]

const transcribeParams = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }
const summarizeParams = {
  videoId: transcribeParams.videoId,
  transcriptJobKey: transcribeJobKey(transcribeParams),
  summaryModel: 'synth-model:1',
}
const receipt = {
  revisionId: 1,
  completedAt: '2026-12-10T00:00:00.000Z',
}

let dir: string
let scratchRoot: string
let heartbeat: ReturnType<typeof vi.fn<JobApiClient['heartbeat']>>
let complete: ReturnType<typeof vi.fn<JobApiClient['complete']>>

beforeEach(() => {
  dir = makeTempDir()
  scratchRoot = path.join(dir, 'scratch')
  mkdirSync(scratchRoot)
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  heartbeat = vi.fn<JobApiClient['heartbeat']>()
  complete = vi.fn<JobApiClient['complete']>().mockImplementation(async (jobKey, request) => ({
    outcome: 'completed',
    receipt: {
      ...receipt,
      jobKey,
      generation: request.generation,
      leaseEpoch: request.leaseEpoch,
      digest: request.digest,
    },
  }))
})

afterEach(() => {
  // 실패한 시험이 프로세스를 남기지 않게 한다
  for (const pid of readFixturePids()) killQuietly(pid)
  removeTempDir(dir)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('잡 실행기: 자식 프로세스 감독', () => {
  it('자식이 코드 0으로 끝나면 영수증을 받고 정상 반환하며, 손자와 (자식이 파일을 쓴) 작업 폴더를 남기지 않는다', async () => {
    const runner = await createFixtureRunner('exit-0')
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).resolves.toBeUndefined()
    await expectAllGone()
    expect(readdirSync(scratchRoot)).toEqual([])
  })

  it('자식이 0이 아닌 코드로 끝나면 complete 없이 오류를 던지고(미룸) 남은 손자와 작업 폴더를 지운다', async () => {
    const runner = await createFixtureRunner('exit-1')
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).rejects.toThrow('코드 1')
    expect(complete).not.toHaveBeenCalled()
    await expectAllGone()
    expect(readdirSync(scratchRoot)).toEqual([])
  })

  it('잡 작업 폴더는 g<세대>-e<epoch>-<sha256(jobKey) 앞 16자>, 권한 0700이고 자식 cwd와 IPC outputDir이 그 폴더다', async () => {
    const runner = await createFixtureRunner('exit-0')
    const lease = createLease(FAR_MS, FAR_MS)
    await runner.run(lease, new AbortController().signal)

    const received = JSON.parse(readFileSync(path.join(dir, 'pids.child'), 'utf8'))
    const jobHash = createHash('sha256').update(lease.jobKey).digest('hex').slice(0, 16)
    // 루트는 기동 때 실제 경로로 해석한다(macOS 임시 디렉터리 /var → /private/var)
    const expectedDir = path.join(realpathSync(scratchRoot), `g2-e3-${jobHash}`)
    expect(received.message.outputDir).toBe(expectedDir)
    expect(received.cwd).toBe(expectedDir)
    expect(received.cwdMode).toBe(0o700)
  })

  it('자식은 IPC로 잡 네 필드와 작업 폴더만 받고, 환경은 허용 목록만, Node 시작 옵션은 물려받지 않는다(감독 프로세스의 워커 토큰·Redis URL 미전달)', async () => {
    const workerEnv = {
      ...validWorkerEnv(dir),
      PATH: process.env.PATH ?? '',
      HOME: dir,
      TMPDIR: dir,
      LANG: 'C.UTF-8',
    }
    for (const [name, value] of Object.entries(workerEnv)) vi.stubEnv(name, value)
    const runner = await createFixtureRunner('exit-0', readWorkerConfig(workerEnv).child.env)
    const lease = createLease(FAR_MS, FAR_MS)
    await runner.run(lease, new AbortController().signal)

    const received = JSON.parse(readFileSync(path.join(dir, 'pids.child'), 'utf8'))
    expect(received.message).toEqual({
      kind: lease.kind,
      params: lease.params,
      videoId: lease.videoId,
      jobKey: lease.jobKey,
      outputDir: expect.any(String),
    })
    const childEnvNames = received.envNames.filter(
      (name: string) => !RUNTIME_ENV_NAMES.includes(name) && !name.startsWith('JOB_FIXTURE_'),
    )
    expect(childEnvNames.sort()).toEqual(['HOME', 'LANG', 'PATH', 'TMPDIR'])
    expect(received.execArgv).toEqual([])
  })

  it.each<[string, FixtureMode, number]>([
    ['SIGTERM으로', 'hang', 0],
    ['SIGTERM을 무시하면 유예 뒤 SIGKILL로', 'ignore-sigterm', TERMINATE_GRACE_MS],
  ])(
    'deadline을 넘기면 %s 자식과 손자를 모두 끝내고 오류를 던진다',
    async (_name, mode, graceMs) => {
      const runner = await createFixtureRunner(mode)
      const startedAt = Date.now()
      await expect(
        runner.run(createLease(FAR_MS, DEADLINE_MS), new AbortController().signal),
      ).rejects.toThrow('deadline')
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(DEADLINE_MS + graceMs)
      await expectAllGone()
    },
    TERMINATE_GRACE_MS + 10_000,
  )

  it('실행 중 종료 신호(signal abort)를 받으면 deadline과 같은 경로로 자식과 손자를 끝내고 complete 없이 오류를 던지며 작업 폴더를 지운다', async () => {
    const runner = await createFixtureRunner('hang')
    const shutdown = new AbortController()
    const running = runner.run(createLease(FAR_MS, FAR_MS), shutdown.signal)
    await waitForFixturePids()
    shutdown.abort()
    await expect(running).rejects.toThrow('종료 신호')
    expect(complete).not.toHaveBeenCalled()
    await expectAllGone()
    expect(readdirSync(scratchRoot)).toEqual([])
  })

  it('종료 신호가 자식 기동 전에 이미 왔으면(claim 중 SIGTERM) 자식을 바로 끝내고 complete 없이 오류를 던진다', async () => {
    const runner = await createFixtureRunner('hang')
    const shutdown = new AbortController()
    shutdown.abort()
    await expect(runner.run(createLease(FAR_MS, FAR_MS), shutdown.signal)).rejects.toThrow(
      '종료 신호',
    )
    expect(complete).not.toHaveBeenCalled()
    expect(readdirSync(scratchRoot)).toEqual([])
  })

  it('실행 중에는 lease로 heartbeat를 보내고, heartbeat가 실패해도 자식을 멈추지 않고 경고만 남긴다', async () => {
    const runner = await createFixtureRunner('exit-0')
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

describe('결과 제출: 빌드된 기본 진입점(dist job-child.js)과 complete', () => {
  const childEnv = { PATH: process.env.PATH ?? '' }

  it.each([
    ['transcribe', transcriptResultSchema],
    ['summarize', summaryResultSchema],
  ] as const)(
    'WORKER_EXECUTOR=fake면 %s 잡의 합성 결과를 lease 값·digest와 함께 complete로 보내고 200이면 반환한다',
    async (kind, resultSchema) => {
      const runner = await createRunner({ executor: 'fake', env: childEnv })
      const lease = createLease(FAR_MS, FAR_MS, kind)
      await expect(runner.run(lease, new AbortController().signal)).resolves.toBeUndefined()

      expect(complete).toHaveBeenCalledTimes(1)
      const [jobKey, request] = complete.mock.calls[0]
      expect(jobKey).toBe(lease.jobKey)
      expect(request).toEqual({
        generation: lease.generation,
        leaseEpoch: lease.leaseEpoch,
        leaseToken: LEASE_TOKEN,
        digest: resultDigest(request.result),
        result: expect.any(Object),
      })
      expect(resultSchema.safeParse(request.result).success).toBe(true)
    },
  )

  it('complete가 200이 아니면(거절) 오류를 던져 잡을 미루게 한다', async () => {
    complete.mockResolvedValue({ outcome: 'rejected', reason: 'lease-lost' })
    const runner = await createRunner({ executor: 'fake', env: childEnv })
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).rejects.toThrow('complete rejected')
  })

  it('WORKER_EXECUTOR가 없으면 자식이 실행하지 않고 0이 아닌 코드로 끝나 complete를 보내지 않는다', async () => {
    const runner = await createRunner({ executor: null, env: childEnv })
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).rejects.toThrow('코드 1')
    expect(complete).not.toHaveBeenCalled()
  })
})

/** 실제 JobModule로 실행기를 조립하고 기동 준비(onModuleInit: 작업 폴더 루트)를 한다(api는 가짜 협력 객체, 자식 진입점은 지정하면 대체) */
async function createRunner(child: WorkerChildConfig, entry?: string): Promise<JobRunner> {
  let builder = Test.createTestingModule({ imports: [JobModule] })
    .overrideProvider(WORKER_CONFIG)
    .useValue({ child, scratchRoot })
    .overrideProvider(JobApiClient)
    .useValue({ heartbeat, complete })
  if (entry) builder = builder.overrideProvider(JOB_CHILD_ENTRY).useValue(entry)
  const moduleRef = await builder.compile()
  const runner = moduleRef.get<ChildProcessJobRunner>(JOB_RUNNER)
  // init()은 큐 소비(Redis 연결)까지 시작하므로 실행기의 준비 훅만 부른다
  await runner.onModuleInit()
  return runner
}

/** fixture 자식 실행기. fixture의 동작·pid 파일은 자식 환경으로 넘긴다 */
function createFixtureRunner(
  mode: FixtureMode,
  env: Record<string, string> = { PATH: process.env.PATH ?? '' },
): Promise<JobRunner> {
  const fixtureEnv = { JOB_FIXTURE_MODE: mode, JOB_FIXTURE_PID_FILE: path.join(dir, 'pids') }
  return createRunner({ executor: null, env: { ...env, ...fixtureEnv } }, FIXTURE)
}

/** lease 남은 시간·deadline을 지금 기준 ms로 둔 claim 응답(기본은 transcribe 잡) */
function createLease(
  leaseMs: number,
  deadlineMs: number,
  kind: ClaimGranted['kind'] = 'transcribe',
): ClaimGranted {
  const base = {
    generation: 2,
    leaseEpoch: 3,
    leaseToken: LEASE_TOKEN,
    leaseExpiresAt: new Date(Date.now() + leaseMs).toISOString(),
    deadlineAt: new Date(Date.now() + deadlineMs).toISOString(),
    videoId: transcribeParams.videoId,
  }
  if (kind === 'transcribe') {
    return { ...base, jobKey: transcribeJobKey(transcribeParams), kind, params: transcribeParams }
  }
  return {
    ...base,
    jobKey: summarizeJobKey({ ...transcribeParams, summaryModel: summarizeParams.summaryModel }),
    kind,
    params: summarizeParams,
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

/** fixture가 자식·손자 pid를 쓸 때까지 기다린다(그때 작업 폴더의 파일도 이미 썼다) */
async function waitForFixturePids(): Promise<void> {
  const deadline = Date.now() + GONE_TIMEOUT_MS
  while (readFixturePids().length < 2) {
    if (Date.now() > deadline) throw new Error('fixture가 pid를 쓰지 않았습니다.')
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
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
