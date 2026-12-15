// 엔진 시험(수동: npm run -w @aitube/worker test:engine, 일반 verify·verify:queue 제외): 실제 yt-dlp·ffmpeg·whisper-cli와
// large-v3 모델로 yt2script 실행기를 잡 실행기(ChildProcessJobRunner)째 돌린다. api와 다운로드 슬롯(늘 바로 허가)은 가짜 협력 객체다.
// 슬롯의 Redis 경합은 test/queue/download-slot.queue.test.ts가 맡는다.
// - 사용자가 지정한 시험용 쇼츠만 내려받는다(YouTube Data API 없음).
// - WORKER_WHISPER_MODELS_DIR(ggml-large-v3.bin이 있는 절대 경로)가 없거나 도구가 PATH에 없으면 건너뛴다.
// - 내려받은 오디오·전사 결과는 OS 임시 폴더의 잡 작업 폴더에만 생기고 시험 뒤 지운다. 전사 문장은 출력하지 않는다.
import { execFileSync } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import {
  type ClaimGranted,
  type CompleteRequest,
  resultDigest,
  transcribeJobKey,
  transcriptResultSchema,
} from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WORKER_CONFIG } from '../../src/common/config/worker-config.module.js'
import { DownloadSlotClient } from '../../src/modules/job/client/download-slot.client.js'
import { JobApiClient } from '../../src/modules/job/client/job-api.client.js'
import type { ChildProcessJobRunner } from '../../src/modules/job/client/job-process.client.js'
import { JobModule } from '../../src/modules/job/job.module.js'
import { JOB_RUNNER } from '../../src/modules/job/job.service.js'
import { makeTempDir, removeTempDir } from '../support/worker-env.js'

interface ProcessRow {
  pid: number
  ppid: number
  pgid: number
  command: string
}

/** 사용자가 지정한 시험용 쇼츠: 전사 1편, 처리 도중 종료 1편 */
const TRANSCRIBE_VIDEO_ID = 'bhJwILGTP_k'
const ABORT_VIDEO_ID = 'KcntZJ8HmEo'
const WHISPER_MODEL = 'large-v3'
const TOOLS = ['yt-dlp', 'ffmpeg', 'whisper-cli']
const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'
const LEASE_MS = 60 * 60_000
const DEADLINE_MS = 20 * 60_000
const TEST_TIMEOUT_MS = 25 * 60_000
const POLL_INTERVAL_MS = 200
const GONE_TIMEOUT_MS = 10_000
const WHITESPACE_PATTERN = /\s+/
/** 늘 바로 허가하는 다운로드 슬롯(이 시험은 워커 하나다) */
const IMMEDIATE_DOWNLOAD_SLOT: Pick<DownloadSlotClient, 'acquire'> = {
  acquire: async () => ({ release: async () => {}, discard: async () => {} }),
}

const modelsDir = process.env.WORKER_WHISPER_MODELS_DIR ?? ''
const isEngineReady =
  path.isAbsolute(modelsDir) &&
  existsSync(path.join(modelsDir, `ggml-${WHISPER_MODEL}.bin`)) &&
  TOOLS.every(isOnPath)

let dir: string
let scratchRoot: string
let complete: ReturnType<typeof vi.fn<JobApiClient['complete']>>

beforeEach(() => {
  dir = makeTempDir()
  scratchRoot = path.join(dir, 'scratch')
  mkdirSync(scratchRoot)
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  complete = vi.fn<JobApiClient['complete']>().mockImplementation(async (jobKey, request) => ({
    outcome: 'completed',
    receipt: {
      jobKey,
      generation: request.generation,
      leaseEpoch: request.leaseEpoch,
      digest: request.digest,
      revisionId: 1,
      completedAt: new Date().toISOString(),
    },
  }))
})

afterEach(() => {
  removeTempDir(dir)
  vi.restoreAllMocks()
})

describe.skipIf(!isEngineReady)('엔진 시험: yt2script 실행기(실제 도구·large-v3)', () => {
  it(
    '쇼츠 1편을 내려받아 large-v3로 전사하고, 계약을 통과하는 결과를 complete로 보낸 뒤 작업 폴더를 지운다',
    async () => {
      const runner = await createRunner()
      const startedAt = Date.now()
      await runner.run(createLease(TRANSCRIBE_VIDEO_ID), new AbortController().signal)
      const elapsedMs = Date.now() - startedAt

      expect(complete).toHaveBeenCalledTimes(1)
      const request = complete.mock.calls[0][1] as CompleteRequest
      expect(request.digest).toBe(resultDigest(request.result))
      const parsed = transcriptResultSchema.parse(request.result)
      expect(parsed.model).toBe(WHISPER_MODEL)
      expect(parsed.segments.length).toBeGreaterThanOrEqual(1)
      expect(readdirSync(scratchRoot)).toEqual([])
      const lastEnd = parsed.segments.at(-1)?.end ?? 0
      console.log(
        `엔진 전사: segments=${parsed.segments.length}, language=${parsed.language}, 마지막 end=${lastEnd}초, 소요=${elapsedMs}ms`,
      )
    },
    TEST_TIMEOUT_MS,
  )

  it(
    '다른 1편을 처리하는 도중 종료 신호를 받으면 자식 프로세스 그룹의 yt-dlp·ffmpeg·whisper-cli를 모두 끝내고 complete 없이 오류를 던진다',
    async () => {
      const runner = await createRunner()
      const shutdown = new AbortController()
      const running = runner.run(createLease(ABORT_VIDEO_ID), shutdown.signal)
      // 처리 도중 자식의 자손을 계속 기록해, 종료 뒤 한 번이라도 본 도구 프로세스가 남았는지 확인한다
      const seen = new Map<number, ProcessRow>()
      const whisper = await waitForDescendant(seen, 'whisper-cli')
      shutdown.abort()

      await expect(running).rejects.toThrow('종료 신호')
      expect(complete).not.toHaveBeenCalled()
      const toolRows = [...seen.values()].filter((row) => findToolName(row.command))
      await expectProcessesGone(toolRows)
      expect(listProcesses().filter((row) => row.pgid === whisper.pgid)).toEqual([])
      expect(readdirSync(scratchRoot)).toEqual([])
      const toolSummary = toolRows.map(
        (row) =>
          `${findToolName(row.command)}(그룹 ${row.pgid === whisper.pgid ? '같음' : '다름'})`,
      )
      console.log(`엔진 종료: 본 도구 프로세스 ${toolSummary.join(', ')}, 잔여 0`)
    },
    TEST_TIMEOUT_MS,
  )
})

/** 실제 JobModule로 yt2script 실행기를 조립한다(api·다운로드 슬롯은 가짜, 자식 환경의 HOME·TMPDIR은 시험 임시 폴더) */
async function createRunner(): Promise<ChildProcessJobRunner> {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: dir,
    TMPDIR: dir,
    LANG: process.env.LANG ?? 'C.UTF-8',
  }
  const moduleRef = await Test.createTestingModule({ imports: [JobModule] })
    .overrideProvider(WORKER_CONFIG)
    .useValue({
      child: {
        whisperModelsDir: modelsDir,
        audioCacheDir: path.join(dir, 'audio-cache'),
        env,
      },
      scratchRoot,
    })
    .overrideProvider(JobApiClient)
    .useValue({ heartbeat: vi.fn(), complete })
    .overrideProvider(DownloadSlotClient)
    .useValue(IMMEDIATE_DOWNLOAD_SLOT)
    .compile()
  const runner = moduleRef.get<ChildProcessJobRunner>(JOB_RUNNER)
  await runner.onModuleInit()
  return runner
}

function createLease(videoId: string): ClaimGranted {
  const params = { videoId, whisperModel: WHISPER_MODEL }
  return {
    jobKey: transcribeJobKey(params),
    generation: 1,
    leaseEpoch: 1,
    leaseToken: LEASE_TOKEN,
    leaseExpiresAt: new Date(Date.now() + LEASE_MS).toISOString(),
    deadlineAt: new Date(Date.now() + DEADLINE_MS).toISOString(),
    videoId,
    kind: 'transcribe',
    params,
  }
}

/** 이 시험 프로세스가 띄운 잡 자식의 자손을 seen에 모으며, 이름이 tool인 자손이 나타날 때까지 기다린다 */
async function waitForDescendant(seen: Map<number, ProcessRow>, tool: string): Promise<ProcessRow> {
  const deadline = Date.now() + DEADLINE_MS
  while (Date.now() < deadline) {
    for (const row of listDescendants(process.pid)) seen.set(row.pid, row)
    const found = [...seen.values()].find((row) => findToolName(row.command) === tool)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  throw new Error(`${tool} 프로세스가 나타나지 않았습니다.`)
}

/** 기록한 프로세스가 모두 사라질 때까지 기다린다(pid 재사용은 명령 이름으로 거른다) */
async function expectProcessesGone(rows: ProcessRow[]): Promise<void> {
  const deadline = Date.now() + GONE_TIMEOUT_MS
  let alive = findAlive(rows)
  while (alive.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
    alive = findAlive(rows)
  }
  expect(alive).toEqual([])
}

function findAlive(rows: ProcessRow[]): ProcessRow[] {
  const current = new Map(listProcesses().map((row) => [row.pid, row]))
  return rows.filter((row) => current.get(row.pid)?.command === row.command)
}

/** root의 자손(자식·손자 …) 전부 */
function listDescendants(root: number): ProcessRow[] {
  return collectDescendants(listProcesses(), root)
}

function collectDescendants(rows: ProcessRow[], parent: number): ProcessRow[] {
  return rows
    .filter((row) => row.ppid === parent)
    .flatMap((row) => [row, ...collectDescendants(rows, row.pid)])
}

function listProcesses(): ProcessRow[] {
  // comm 대신 전체 명령: yt-dlp는 파이썬 스크립트라 실행 파일 이름이 인터프리터로 보인다
  const output = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8' })
  return output
    .split('\n')
    .map((line) => line.trim().split(WHITESPACE_PATTERN))
    .filter((fields) => fields.length >= 4)
    .map(([pid, ppid, pgid, ...command]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      command: command.join(' '),
    }))
}

/** 명령의 실행 파일(또는 인터프리터가 실행하는 스크립트) 이름이 도구 이름이면 그 이름 */
function findToolName(command: string): string | undefined {
  const [executable, script] = command.split(' ')
  return TOOLS.find(
    (tool) => path.basename(executable) === tool || path.basename(script ?? '') === tool,
  )
}

function isOnPath(tool: string): boolean {
  return (process.env.PATH ?? '').split(path.delimiter).some((entry) => {
    try {
      accessSync(path.join(entry, tool), constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}
