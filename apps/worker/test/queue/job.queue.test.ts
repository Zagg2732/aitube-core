// fresh 큐 소비 통합 시험(실제 Redis). npm run verify:queue가 격리 Compose의 redis를 띄우고 AITUBE_TEST_REDIS_URL을 넘겨 실행한다.
// claim은 로컬 가짜 api(listen(0, '127.0.0.1'))가 답한다. 응답별로 BullMQ 잡이 completed·delayed(지연 시각)로 가고
// failed로 새지 않는지, 종료가 진행 중 잡을 기다리는지, 빌드된 dist/main.js가 401이면 소비를 멈추고 0이 아닌 코드로 끝나는지,
// 실행 중 자식이 있을 때 SIGTERM을 받으면 자식 트리를 끝내고 잡을 미룬 뒤 코드 0으로 끝나는지 본다.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import {
  type ClaimGranted,
  DISPATCH_JOB_NAME,
  type DispatchPayload,
  dispatchJobId,
  FRESH_QUEUE,
  transcribeJobKey,
} from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerConfig } from '../../src/common/config/worker-config.js'
import { WORKER_CONFIG } from '../../src/common/config/worker-config.module.js'
import { JobModule } from '../../src/modules/job/job.module.js'
import { JOB_RUNNER, type JobRunner } from '../../src/modules/job/job.service.js'
import {
  makeTempDir,
  removeTempDir,
  SYNTH_AUDIO_CACHE_DIR,
  SYNTH_DOWNLOAD_SLOT,
  SYNTH_LIVENESS_OFF,
  SYNTH_SUMMARY_CONTEXT_LENGTH,
  SYNTH_TOKEN,
  SYNTH_WHISPER_MODELS_DIR,
} from '../support/worker-env.js'

/** 가짜 api가 받은 claim */
interface ReceivedClaim {
  jobKey: string
  body: unknown
}

/** 기다리는 조건(참이면 끝) */
type ReadinessCheck = () => boolean

/** 빌드된 워커 프로세스 실행 */
interface WorkerRun {
  child: ChildProcess
  output: () => string
  exited: Promise<Exit>
}

interface Reply {
  status: number
  body?: unknown
}

interface Exit {
  code: number | null
  signal: NodeJS.Signals | null
}

const testRedisUrl = process.env.AITUBE_TEST_REDIS_URL
if (!testRedisUrl) {
  throw new Error(
    'AITUBE_TEST_REDIS_URL이 없습니다. 워커 큐 시험은 npm run verify:queue로 실행하세요.',
  )
}

const MAIN = path.resolve(import.meta.dirname, '../../dist/main.js')
/** 빌드된 워커의 잡 자식을 감독 fixture로 바꾸는 시험 전용 preload */
const FORK_FIXTURE_PRELOAD = path.resolve(
  import.meta.dirname,
  '../fixtures/fork-job-child.preload.mjs',
)
/** 시험용 미룸 기본 간격(ms). 지터는 0~50%다 */
const RETRY_DELAY_MS = 60_000
const WAIT_TIMEOUT_MS = 10_000
const POLL_INTERVAL_MS = 50
/** 종료가 진행 중 잡을 기다리는지 볼 때, 잡을 놓아주기 전에 지켜보는 시간 */
const HOLD_MS = 500
const DELAYED_SCORE_FACTOR = 0x1000
const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'

const transcribeParams = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }
const payload: DispatchPayload = { jobKey: transcribeJobKey(transcribeParams), generation: 2 }
const granted: ClaimGranted = {
  ...payload,
  leaseEpoch: 3,
  leaseToken: LEASE_TOKEN,
  leaseExpiresAt: '2026-12-10T00:01:00.000Z',
  deadlineAt: '2026-12-10T00:30:00.000Z',
  kind: 'transcribe',
  videoId: transcribeParams.videoId,
  params: transcribeParams,
}

const redis = new Redis(testRedisUrl, { maxRetriesPerRequest: 1 })
const queue = new Queue(FRESH_QUEUE, { connection: redis })

let server: Server
let baseUrl: string
let reply: Reply
let claims: ReceivedClaim[]
/** claim 밖의 내부 API 호출(heartbeat·complete) 동작 이름 */
let otherOperations: string[]
let app: TestingModule | undefined
/** JobModule 조립 시험의 작업 폴더 루트(기동 때 실행기가 준비한다) */
let consumerScratchRoot: string

beforeAll(async () => {
  consumerScratchRoot = makeTempDir()
  server = createServer((request, response) => void answerApi(request, response))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

beforeEach(async () => {
  await redis.flushdb()
  claims = []
  otherOperations = []
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  await app?.close()
  app = undefined
  vi.restoreAllMocks()
})

afterAll(async () => {
  await queue.close()
  redis.disconnect()
  await new Promise((resolve) => server.close(resolve))
  removeTempDir(consumerScratchRoot)
})

describe('fresh 큐 소비: claim 결과별 BullMQ 처리(실제 Redis)', () => {
  it('409 superseded면 잡의 jobKey·세대로 claim하고 ACK해 completed로 끝낸다', async () => {
    reply = { status: 409, body: { reason: 'superseded' } }
    await startConsumer()
    await addJob()
    expect(await waitForSettledState()).toBe('completed')
    expect(claims).toEqual([{ jobKey: payload.jobKey, body: { generation: payload.generation } }])
  })

  it('404 not-found면 ACK해 completed로 끝내고 그 잡의 경고 로그를 남긴다', async () => {
    reply = { status: 404, body: { reason: 'not-found' } }
    await startConsumer()
    await addJob()
    expect(await waitForSettledState()).toBe('completed')
    expect(hasJobLog('warn')).toBe(true)
  })

  it('granted면 실행기가 claim의 lease를 받고, 정상 반환하면 잡을 ACK한다', async () => {
    reply = { status: 200, body: granted }
    const runner = { run: vi.fn<JobRunner['run']>().mockResolvedValue('completed') }
    await startConsumer(runner)
    await addJob()
    expect(await waitForSettledState()).toBe('completed')
    expect(runner.run).toHaveBeenCalledWith(granted, expect.any(AbortSignal))
  })

  it('410 failed(시도 상한·이미 FAILED)면 ACK해 completed로 끝내고 그 잡의 경고 로그를 남긴다', async () => {
    reply = { status: 410, body: { reason: 'failed' } }
    await startConsumer()
    await addJob()
    expect(await waitForSettledState()).toBe('completed')
    expect(hasJobLog('warn')).toBe(true)
  })

  it('423 lease-active면 응답의 retryAt까지 미룬다', async () => {
    const retryAt = new Date(Date.now() + RETRY_DELAY_MS)
    reply = { status: 423, body: { reason: 'lease-active', retryAt: retryAt.toISOString() } }
    await startConsumer()
    await addJob()
    expect(await waitForSettledState()).toBe('delayed')
    expect(await readDelayedUntil()).toBe(retryAt.getTime())
  })

  it.each<[string, Reply, 'error' | null]>([
    // api 장애(429·5xx·네트워크)
    ['503 unavailable', { status: 503 }, null],
    // 계약 위반·예상 밖 상태(JobApiError): claim 단계의 예외. api 계약 어긋남을 식별할 오류 로그를 남긴다
    ['400 클라이언트 오류', { status: 400 }, 'error'],
    // 기본 실행기: 빌드된 자식 진입점(yt2script)이 모델 파일이 없어 0이 아닌 코드로 끝난 실행 단계의 예외
    ['granted 뒤 실행 오류', { status: 200, body: granted }, null],
  ])('%s면 failed로 보내지 않고 기본 간격+지터만큼 미룬다', async (_name, answer, logLevel) => {
    reply = answer
    await startConsumer()
    const before = Date.now()
    await addJob()
    expect(await waitForSettledState()).toBe('delayed')
    const until = await readDelayedUntil()
    expect(until).toBeGreaterThanOrEqual(before + RETRY_DELAY_MS)
    expect(until).toBeLessThanOrEqual(Date.now() + RETRY_DELAY_MS * 1.5)
    if (logLevel) expect(hasJobLog(logLevel)).toBe(true)
  })

  it('종료(close)는 새 잡을 받지 않고 진행 중 잡이 끝나기를 기다린 뒤 ACK하고 닫는다', async () => {
    reply = { status: 200, body: granted }
    const release = Promise.withResolvers<'completed'>()
    const started = Promise.withResolvers<void>()
    const runner: JobRunner = {
      run: () => {
        started.resolve()
        return release.promise
      },
    }
    const current = await startConsumer(runner)
    await addJob()
    await started.promise
    let isClosed = false
    const closing = current.close().then(() => {
      isClosed = true
    })
    app = undefined
    await addJob({ jobKey: payload.jobKey, generation: payload.generation + 1 })
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS))
    expect(isClosed).toBe(false)

    release.resolve('completed')
    await closing
    expect(await readState()).toBe('completed')
    expect(claims).toHaveLength(1)
  })
})

describe('빌드된 워커 프로세스(dist/main.js)', () => {
  let home: string
  let run: WorkerRun | undefined

  beforeEach(() => {
    home = makeTempDir()
  })

  afterEach(() => {
    const child = run?.child
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    run = undefined
    // 실패한 시험이 fixture 자식·손자를 남기지 않게 한다
    for (const pid of readFixturePids(home)) killQuietly(pid)
    removeTempDir(home)
  })

  it('claim이 401이면 그 잡을 미루고 다음 잡을 claim하지 않은 채 0이 아닌 코드로 끝난다', async () => {
    reply = { status: 401 }
    await addJob()
    const next = { jobKey: payload.jobKey, generation: payload.generation + 1 }
    await addJob(next)

    run = startWorker(home)
    const result = await run.exited
    expect(result.signal).toBeNull()
    expect(result.code).not.toBe(0)
    expect(await readState()).toBe('delayed')
    expect(await readState(next)).toBe('waiting')
    expect(claims).toHaveLength(1)
    expect(run.output()).not.toContain(SYNTH_TOKEN)
  }, 20_000)

  it('실행 중인 자식이 있을 때 SIGTERM을 받으면 자식·손자를 끝내고 complete 없이 잡을 미룬 뒤 작업 폴더를 지우고 코드 0으로 끝난다', async () => {
    reply = { status: 200, body: createActiveLease() }
    await addJob()
    const scratchRoot = path.join(home, 'scratch')
    run = startWorker(home, {
      nodeArgs: ['--import', FORK_FIXTURE_PRELOAD],
      env: { JOB_FIXTURE_MODE: 'hang', JOB_FIXTURE_PID_FILE: path.join(home, 'pids') },
    })
    // pid 파일이 있으면 자식·손자가 돌고 있고, 자식은 작업 폴더에 파일을 이미 썼다
    await waitFor(() => readFixturePids(home).length === 2)
    expect(readdirSync(scratchRoot)).toHaveLength(1)

    run.child.kill('SIGTERM')
    expect(await run.exited).toEqual({ code: 0, signal: null })
    await waitFor(() => !readFixturePids(home).some(isAlive))
    expect(otherOperations).not.toContain('complete')
    expect(await readState()).toBe('delayed')
    expect(readdirSync(scratchRoot)).toEqual([])
  }, 20_000)
})

/** JobModule을 실제로 조립해 소비를 시작한다(설정은 가짜 api·격리 Redis, 실행기는 지정하면 대체) */
async function startConsumer(runner?: JobRunner): Promise<TestingModule> {
  let builder = Test.createTestingModule({ imports: [JobModule] })
    .overrideProvider(WORKER_CONFIG)
    .useValue(createConfig())
  if (runner) builder = builder.overrideProvider(JOB_RUNNER).useValue(runner)
  const moduleRef = await builder.compile()
  await moduleRef.init()
  app = moduleRef
  return moduleRef
}

function createConfig(): WorkerConfig {
  return {
    api: { url: baseUrl, token: SYNTH_TOKEN, timeoutMs: 2000 },
    redis: { url: testRedisUrl as string },
    queue: { retryDelayMs: RETRY_DELAY_MS },
    // 합성 모델 폴더(없음)라 yt2script가 첫 단계(check-model)에서 끝난다. PATH를 넘기지 않아 도구·네트워크도 쓰지 않는다
    child: {
      whisperModelsDir: SYNTH_WHISPER_MODELS_DIR,
      audioCacheDir: SYNTH_AUDIO_CACHE_DIR,
      summaryContextLength: SYNTH_SUMMARY_CONTEXT_LENGTH,
      env: {},
    },
    downloadSlot: SYNTH_DOWNLOAD_SLOT,
    liveness: SYNTH_LIVENESS_OFF,
    scratchRoot: consumerScratchRoot,
  }
}

/** relay와 같은 이름·jobId·attempts 1로 잡을 넣는다 */
async function addJob(dispatch: DispatchPayload = payload): Promise<void> {
  await queue.add(DISPATCH_JOB_NAME, dispatch, { jobId: dispatchJobId(dispatch), attempts: 1 })
}

async function readState(dispatch: DispatchPayload = payload): Promise<string> {
  return queue.getJobState(dispatchJobId(dispatch))
}

/**
 * 그 수준의 로그 중 시험 잡(jobKey·세대)을 가리키는 것이 있는지. 문장 전체는 보지 않는다.
 * 큐 소비 잡 로그는 구조화 필드(job.id·job.generation) 객체이고, 실행기 로그는 `job=<jobKey> g<세대>` 라벨 문자열이다
 */
function hasJobLog(level: 'warn' | 'error'): boolean {
  return vi.mocked(Logger.prototype[level]).mock.calls.some(([message]) => isJobLog(message))
}

function isJobLog(message: unknown): boolean {
  if (typeof message === 'string') {
    return message.includes(payload.jobKey) && message.includes(`g${payload.generation}`)
  }
  const fields = message as Record<string, unknown> | null
  return fields?.['job.id'] === payload.jobKey && fields['job.generation'] === payload.generation
}

/** 대기·실행을 벗어날 때까지 기다린 상태(completed·delayed·failed) */
async function waitForSettledState(): Promise<string> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS
  for (;;) {
    const state = await readState()
    if (state !== 'waiting' && state !== 'active') return state
    if (Date.now() > deadline) throw new Error(`잡이 ${state}에 머물러 있습니다.`)
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}

/** delayed 집합의 점수(지연 시각 × 0x1000 + 순번)에서 지연 시각(epoch ms) */
async function readDelayedUntil(): Promise<number> {
  const score = await redis.zscore(`bull:${FRESH_QUEUE}:delayed`, dispatchJobId(payload))
  return Math.floor(Number(score) / DELAYED_SCORE_FACTOR)
}

/** claim에는 reply로 답하고, 그 밖의 호출(heartbeat·complete)은 동작 이름만 기록하고 503으로 답한다 */
async function answerApi(request: IncomingMessage, response: ServerResponse): Promise<void> {
  let text = ''
  for await (const chunk of request) text += chunk
  const [, , , encodedJobKey, operation] = request.url?.split('/') ?? []
  if (operation !== 'claim') {
    otherOperations.push(operation)
    response.writeHead(503).end()
    return
  }
  claims.push({ jobKey: decodeURIComponent(encodedJobKey), body: JSON.parse(text) })
  response.writeHead(reply.status, { 'content-type': 'application/json' })
  response.end(reply.body === undefined ? '' : JSON.stringify(reply.body))
}

/** 지금 기준으로 유효한 lease(만료 60초 뒤, deadline 30분 뒤): 자식이 deadline 전에 끝나지 않게 한다 */
function createActiveLease(): ClaimGranted {
  return {
    ...granted,
    leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    deadlineAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  }
}

/** 빌드된 워커를 최소 환경과 격리 Redis·가짜 api 설정으로 띄운다(HOME과 작업 폴더 루트는 임시 디렉터리) */
function startWorker(
  home: string,
  extra: { nodeArgs?: string[]; env?: Record<string, string> } = {},
): WorkerRun {
  const child = spawn(process.execPath, [...(extra.nodeArgs ?? []), MAIN], {
    env: {
      PATH: process.env.PATH ?? '',
      HOME: home,
      NO_COLOR: '1',
      AITUBE_API_URL: baseUrl,
      WORKER_TOKEN: SYNTH_TOKEN,
      REDIS_URL: testRedisUrl as string,
      WORKER_SCRATCH_ROOT: path.join(home, 'scratch'),
      WORKER_WHISPER_MODELS_DIR: SYNTH_WHISPER_MODELS_DIR,
      WORKER_SUMMARY_CONTEXT_LENGTH: String(SYNTH_SUMMARY_CONTEXT_LENGTH),
      WORKER_RETRY_DELAY_MS: String(RETRY_DELAY_MS),
      ...extra.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout?.on('data', (chunk) => {
    output += chunk
  })
  child.stderr?.on('data', (chunk) => {
    output += chunk
  })
  const exited = new Promise<Exit>((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal })),
  )
  return { child, output: () => output, exited }
}

async function waitFor(isReady: ReadinessCheck): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS
  while (!isReady()) {
    if (Date.now() > deadline) throw new Error('조건을 기다리다 시간이 지났습니다.')
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}

/** fixture가 쓴 자식·손자 pid(아직 쓰지 않았으면 빈 배열) */
function readFixturePids(home: string): number[] {
  const file = path.join(home, 'pids')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split(' ').map(Number)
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
