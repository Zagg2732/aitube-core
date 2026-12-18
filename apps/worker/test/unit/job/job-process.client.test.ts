// 잡 실행기(ChildProcessJobRunner): 실제 자식 프로세스로 감독과 결과 제출을 확인한다.
// - 감독: fixture 자식(작업 폴더에 파일을 쓰고 손자 하나를 띄운다)으로 종료 결과, deadline 초과·종료 신호 시 프로세스 그룹 종료
//   (SIGTERM, 무시하면 SIGKILL), 실행 중 heartbeat, 자식 최소 환경, 잡별 작업 폴더(이름·권한·cwd, 처리 뒤 삭제)
// - 다운로드 슬롯: 자식의 IPC 요청에 슬롯(가짜 DownloadSlotClient)을 잡아 허가하고, 놓기 요청·자식 종료에 놓으며, 대기는 deadline에서 멈춘다
// - 제출: fixture 자식의 결과 → digest·complete, 실패 kind·단계 → 영구 실패면 fail, 응답에 따른 반환·오류
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import {
  type ClaimGranted,
  classifyJobKey,
  resultDigest,
  summarizeJobKey,
  transcribeJobKey,
} from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readWorkerConfig,
  type WorkerChildConfig,
} from '../../../src/common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../src/common/config/worker-config.module.js'
import {
  DownloadSlotClient,
  type DownloadSlotHold,
} from '../../../src/modules/job/client/download-slot.client.js'
import { JobApiClient } from '../../../src/modules/job/client/job-api.client.js'
import {
  type ChildProcessJobRunner,
  JOB_CHILD_ENTRY,
  TERMINATE_GRACE_MS,
} from '../../../src/modules/job/client/job-process.client.js'
import { JobModule } from '../../../src/modules/job/job.module.js'
import { JOB_RUNNER, type JobRunner } from '../../../src/modules/job/job.service.js'
import {
  makeTempDir,
  removeTempDir,
  SYNTH_AUDIO_CACHE_DIR,
  SYNTH_SUMMARY_CONTEXT_LENGTH,
  SYNTH_WHISPER_MODELS_DIR,
  validWorkerEnv,
} from '../../support/worker-env.js'

type FixtureMode =
  | 'exit-0'
  | 'exit-1'
  | 'hang'
  | 'ignore-sigterm'
  | 'fail-permanent'
  | 'fail-retryable'
  | 'slot'
  | 'slot-no-release'
  | 'slot-ignore-sigterm'

const FIXTURE = path.resolve(import.meta.dirname, '../../fixtures/job-child.fixture.mjs')
const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'
/** fixture 자식(exit-0)이 IPC로 돌려주는 합성 결과 */
const FIXTURE_RESULT = { synthetic: true }
/** 자식이 손자를 띄우고 pid 파일을 쓸 시간을 둔 deadline */
const DEADLINE_MS = 1500
const FAR_MS = 60 * 60_000
const GONE_TIMEOUT_MS = 3000
const POLL_INTERVAL_MS = 50
/** 종료 시작 뒤(유예 중) 늦게 잡히는 슬롯: deadline 뒤 이만큼 지나 획득을 돌려준다 */
const LATE_ACQUIRE_AFTER_DEADLINE_MS = 1000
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
/** 요약 잡의 claim 실행 입력(합성) */
const summarizeInput = {
  title: '합성 제목',
  segments: [{ start: 0, end: 1.761, text: '합성 문장' }],
}
const receipt = {
  revisionId: 1,
  completedAt: '2026-12-10T00:00:00.000Z',
}

let dir: string
let scratchRoot: string
let heartbeat: ReturnType<typeof vi.fn<JobApiClient['heartbeat']>>
let complete: ReturnType<typeof vi.fn<JobApiClient['complete']>>
let fail: ReturnType<typeof vi.fn<JobApiClient['fail']>>
let acquireSlot: ReturnType<typeof vi.fn<DownloadSlotClient['acquire']>>
let releaseSlot: ReturnType<typeof vi.fn<DownloadSlotHold['release']>>
let discardSlot: ReturnType<typeof vi.fn<DownloadSlotHold['discard']>>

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
  fail = vi.fn<JobApiClient['fail']>().mockImplementation(async (jobKey, request) => ({
    outcome: 'recorded',
    receipt: {
      jobKey,
      generation: request.generation,
      leaseEpoch: request.leaseEpoch,
      kind: request.kind,
      stage: request.stage,
      failedAt: '2026-12-10T00:00:00.000Z',
    },
  }))
  releaseSlot = vi.fn<DownloadSlotHold['release']>().mockResolvedValue()
  discardSlot = vi.fn<DownloadSlotHold['discard']>().mockResolvedValue()
  acquireSlot = vi
    .fn<DownloadSlotClient['acquire']>()
    .mockResolvedValue({ release: releaseSlot, discard: discardSlot })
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
    ).resolves.toBe('completed')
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

  it.each<ClaimGranted['kind']>(['transcribe', 'summarize', 'classify'])(
    '%s 잡의 자식은 IPC로 잡 필드(요약·분류는 실행 입력까지)·작업 폴더·실행기 설정만 받고, 환경은 허용 목록만, Node 시작 옵션은 물려받지 않는다(감독 프로세스의 워커 토큰·Redis URL 미전달)',
    async (kind) => {
      const workerEnv = {
        ...validWorkerEnv(scratchRoot),
        PATH: process.env.PATH ?? '',
        HOME: dir,
        TMPDIR: dir,
        LANG: 'C.UTF-8',
      }
      for (const [name, value] of Object.entries(workerEnv)) vi.stubEnv(name, value)
      const runner = await createFixtureRunner('exit-0', readWorkerConfig(workerEnv).child.env)
      const lease = createLease(FAR_MS, FAR_MS, kind)
      await runner.run(lease, new AbortController().signal)

      const received = JSON.parse(readFileSync(path.join(dir, 'pids.child'), 'utf8'))
      expect(received.message).toEqual({
        kind: lease.kind,
        params: lease.params,
        ...(lease.kind !== 'transcribe' && { input: lease.input }),
        videoId: lease.videoId,
        jobKey: lease.jobKey,
        outputDir: expect.any(String),
        whisperModelsDir: SYNTH_WHISPER_MODELS_DIR,
        audioCacheDir: SYNTH_AUDIO_CACHE_DIR,
        summaryContextLength: SYNTH_SUMMARY_CONTEXT_LENGTH,
      })
      const childEnvNames = received.envNames.filter(
        (name: string) => !RUNTIME_ENV_NAMES.includes(name) && !name.startsWith('JOB_FIXTURE_'),
      )
      expect(childEnvNames.sort()).toEqual(['HOME', 'LANG', 'PATH', 'TMPDIR'])
      expect(received.execArgv).toEqual([])
    },
  )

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
    await expect(runner.run(lease, new AbortController().signal)).resolves.toBe('completed')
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

describe('자식 진행 로그', () => {
  it('자식이 IPC로 보낸 진행은 결과로 쓰지 않고 잡 라벨과 함께 부모 Logger 정보 로그로 남긴다', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
    const runner = await createFixtureRunner('exit-0')
    const lease = createLease(FAR_MS, FAR_MS)
    await expect(runner.run(lease, new AbortController().signal)).resolves.toBe('completed')

    const progressLines = log.mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.includes(`job=${lease.jobKey} g${lease.generation}`))
    expect(progressLines).toHaveLength(2)
    expect(progressLines[0]).toContain('캐시 적중')
    expect(progressLines[1]).toContain('transcribe')
    expect(progressLines[1]).toContain('50%')
    expect(complete.mock.calls[0][1].result).toEqual(FIXTURE_RESULT)
  })
})

describe('다운로드 슬롯: 자식의 IPC 요청', () => {
  it.each<[string, FixtureMode]>([
    ['놓기 요청을 보내면', 'slot'],
    ['놓지 않고 끝나도(다운로드 전에 끝난 자식) 자식 종료 뒤에', 'slot-no-release'],
  ])('자식이 요청하면 슬롯을 잡아 허가하고, %s 한 번 놓는다', async (_name, mode) => {
    const runner = await createFixtureRunner(mode)
    const lease = createLease(FAR_MS, FAR_MS)
    // fixture는 허가를 받아야 결과를 보낸다
    await expect(runner.run(lease, new AbortController().signal)).resolves.toBe('completed')
    expect(acquireSlot).toHaveBeenCalledTimes(1)
    expect(acquireSlot.mock.calls[0][0]).toContain(lease.jobKey)
    // 허가한 슬롯은 다운로드를 시작했으므로 간격을 두고 놓는다
    expect(releaseSlot).toHaveBeenCalledTimes(1)
    expect(discardSlot).not.toHaveBeenCalled()
    await expectAllGone()
  })

  it('슬롯을 기다리는 중에 deadline을 넘기면 자식을 끝내고 슬롯 대기도 멈춘다(무한 대기 없음)', async () => {
    let stop: AbortSignal | undefined
    acquireSlot.mockImplementation((_label, signal) => {
      stop = signal
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })
    const runner = await createFixtureRunner('slot')
    await expect(
      runner.run(createLease(FAR_MS, DEADLINE_MS), new AbortController().signal),
    ).rejects.toThrow('deadline')
    expect(stop?.aborted).toBe(true)
    expect(releaseSlot).not.toHaveBeenCalled()
    expect(discardSlot).not.toHaveBeenCalled()
    expect(complete).not.toHaveBeenCalled()
    await expectAllGone()
  })

  it(
    '트리 종료를 시작한 뒤(유예 중 자식이 살아 있음) 늦게 잡힌 슬롯은 허가하지 않고 간격 없이 바로 한 번 놓는다',
    async () => {
      // 진행 중이던 SET이 종료 신호를 무시하고 늦게 성공한 경우
      acquireSlot.mockImplementation(async () => {
        await new Promise((resolve) =>
          setTimeout(resolve, DEADLINE_MS + LATE_ACQUIRE_AFTER_DEADLINE_MS),
        )
        return { release: releaseSlot, discard: discardSlot }
      })
      const runner = await createFixtureRunner('slot-ignore-sigterm')
      await expect(
        runner.run(createLease(FAR_MS, DEADLINE_MS), new AbortController().signal),
      ).rejects.toThrow('deadline')
      expect(existsSync(path.join(dir, 'pids.granted'))).toBe(false)
      expect(discardSlot).toHaveBeenCalledTimes(1)
      expect(releaseSlot).not.toHaveBeenCalled()
      expect(complete).not.toHaveBeenCalled()
      await expectAllGone()
    },
    TERMINATE_GRACE_MS + 10_000,
  )
})

describe('결과 제출: 자식 결과와 complete', () => {
  it('자식이 돌려준 결과를 lease 값·digest와 함께 complete로 보내고 200이면 반환한다', async () => {
    const runner = await createFixtureRunner('exit-0')
    const lease = createLease(FAR_MS, FAR_MS)
    await expect(runner.run(lease, new AbortController().signal)).resolves.toBe('completed')

    expect(complete).toHaveBeenCalledTimes(1)
    const [jobKey, request] = complete.mock.calls[0]
    expect(jobKey).toBe(lease.jobKey)
    expect(request).toEqual({
      generation: lease.generation,
      leaseEpoch: lease.leaseEpoch,
      leaseToken: LEASE_TOKEN,
      digest: resultDigest(FIXTURE_RESULT),
      result: FIXTURE_RESULT,
    })
  })

  it('complete가 200이 아니면(거절) 오류를 던져 잡을 미루게 한다', async () => {
    complete.mockResolvedValue({ outcome: 'rejected', reason: 'lease-lost' })
    const runner = await createFixtureRunner('exit-0')
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).rejects.toThrow('complete rejected')
  })
})

describe('결과 제출: 자식의 실패 kind·단계와 fail', () => {
  it('영구 실패(video-unavailable)면 lease 값과 kind·단계만 fail로 보내고, 200이면 failed를 반환하며 작업 폴더를 지운다', async () => {
    const runner = await createFixtureRunner('fail-permanent')
    const lease = createLease(FAR_MS, FAR_MS)
    await expect(runner.run(lease, new AbortController().signal)).resolves.toBe('failed')

    expect(complete).not.toHaveBeenCalled()
    expect(fail).toHaveBeenCalledWith(lease.jobKey, {
      generation: lease.generation,
      leaseEpoch: lease.leaseEpoch,
      leaseToken: LEASE_TOKEN,
      kind: 'video-unavailable',
      stage: 'fetch-video-info',
    })
    expect(readdirSync(scratchRoot)).toEqual([])
  })

  it('fail이 200이 아니면(거절·api 장애) 오류를 던져 잡을 미루게 한다', async () => {
    fail.mockResolvedValue({ outcome: 'unavailable', cause: 'network' })
    const runner = await createFixtureRunner('fail-permanent')
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).rejects.toThrow('fail unavailable')
  })

  it('영구가 아닌 실패(transcription-failed)는 fail·complete 없이 오류를 던진다(미룸, 시도 상한에서 끝난다)', async () => {
    const runner = await createFixtureRunner('fail-retryable')
    await expect(
      runner.run(createLease(FAR_MS, FAR_MS), new AbortController().signal),
    ).rejects.toThrow('코드 1')
    expect(fail).not.toHaveBeenCalled()
    expect(complete).not.toHaveBeenCalled()
  })
})

/** 실제 JobModule로 실행기를 조립하고 기동 준비(onModuleInit: 작업 폴더 루트)를 한다(api는 가짜 협력 객체, 자식 진입점은 fixture) */
async function createRunner(child: WorkerChildConfig): Promise<JobRunner> {
  const moduleRef = await Test.createTestingModule({ imports: [JobModule] })
    .overrideProvider(WORKER_CONFIG)
    .useValue({ child, scratchRoot })
    .overrideProvider(JobApiClient)
    .useValue({ heartbeat, complete, fail })
    .overrideProvider(DownloadSlotClient)
    .useValue({ acquire: acquireSlot })
    .overrideProvider(JOB_CHILD_ENTRY)
    .useValue(FIXTURE)
    .compile()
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
  return createRunner({
    whisperModelsDir: SYNTH_WHISPER_MODELS_DIR,
    audioCacheDir: SYNTH_AUDIO_CACHE_DIR,
    summaryContextLength: SYNTH_SUMMARY_CONTEXT_LENGTH,
    env: { ...env, ...fixtureEnv },
  })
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
  if (kind === 'classify') {
    const params = { videoId: base.videoId, classificationModel: 'synth-classify:1' }
    const input = {
      title: '합성 영상',
      description: '',
      oneLine: '합성 요약',
      keyPoints: [],
      examples: [],
    }
    return { ...base, jobKey: classifyJobKey(params), kind, params, input }
  }
  return {
    ...base,
    jobKey: summarizeJobKey({ ...transcribeParams, summaryModel: summarizeParams.summaryModel }),
    kind,
    params: summarizeParams,
    input: summarizeInput,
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
