// 요약 엔진 시험(수동: npm run -w @aitube/worker test:engine -- test/engine/yt2script-summary.engine.test.ts):
// 이 기기의 Ollama(yt2script 기본 주소)와 설치된 gemma4:12b로 yt2script 요약 실행기를 잡 실행기(ChildProcessJobRunner)째 돌린다.
// - 입력은 합성 전사 세그먼트다(YouTube 접속 없음). api는 가짜 협력 객체다.
// - Ollama에 닿지 않거나 gemma4:12b가 없으면 건너뛴다. 모델 내려받기·삭제·설정 변경은 하지 않는다(목록·실행 상태 조회만).
// - 요약 문장은 출력하지 않는다. 실행 상태(`/api/ps`, `ollama ps`와 같다)는 모델 이름만 기록하고 단정하지 않는다.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import {
  type ClaimGranted,
  type CompleteRequest,
  resultDigest,
  summarizeJobKey,
  summaryResultSchema,
  transcribeJobKey,
} from '@aitube/job-contracts'
import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listOllamaModels, OLLAMA_URL } from 'yt2script'
import { WORKER_CONFIG } from '../../src/common/config/worker-config.module.js'
import { JobApiClient } from '../../src/modules/job/client/job-api.client.js'
import type { ChildProcessJobRunner } from '../../src/modules/job/client/job-process.client.js'
import { JobModule } from '../../src/modules/job/job.module.js'
import { JOB_RUNNER } from '../../src/modules/job/job.service.js'
import { makeTempDir, removeTempDir } from '../support/worker-env.js'

interface ProcessRow {
  pid: number
  ppid: number
  command: string
}

const SUMMARY_MODEL = 'gemma4:12b'
/** 시험 입력이 짧아 운영 예시(98304)보다 작게 둔다 */
const CONTEXT_LENGTH = 8192
const VIDEO_ID = 'Synth_sum-1'
const LEASE_TOKEN = 'synthLeaseToken_0123456789-abcdefghijABCDEF'
const LEASE_MS = 60 * 60_000
const DEADLINE_MS = 20 * 60_000
const TEST_TIMEOUT_MS = 25 * 60_000
const POLL_INTERVAL_MS = 200
const UNLOAD_TIMEOUT_MS = 15_000
/** 모델이 실행 목록에 오른 뒤 생성이 진행되도록 두는 시간(앞 시험이 모델을 남겨 두면 목록에는 바로 오른다) */
const GENERATION_WAIT_MS = 5000
const GONE_TIMEOUT_MS = 10_000
const WHITESPACE_PATTERN = /\s+/

/** 합성 전사(가상의 강의): 실제 영상 문장이 아니다 */
const SYNTH_SENTENCES = [
  '안녕하세요, 오늘은 동네 빵집의 재고 관리를 자동화한 과정을 이야기하겠습니다',
  '처음에는 종이 장부에 밀가루와 버터 사용량을 손으로 적었습니다',
  '매주 금요일마다 장부를 합산하느라 두 시간씩 걸렸습니다',
  '그래서 스프레드시트로 옮기고 품목별 하루 사용량을 입력하기 시작했습니다',
  '다음 단계로 작은 파이썬 스크립트가 시트를 읽어 부족한 재료를 계산하게 했습니다',
  '스크립트는 지난 4주 평균 사용량과 현재 재고를 비교합니다',
  '재고가 사흘치 아래로 떨어지면 주문 목록에 올립니다',
  '여기서 로컬 언어 모델을 붙여 주문 메모를 자연스러운 문장으로 쓰게 했습니다',
  '모델은 노트북에서 돌아가서 거래처 정보가 밖으로 나가지 않습니다',
  '문제도 있었습니다, 명절 전주에는 평균이 맞지 않아 주문이 모자랐습니다',
  '그래서 달력에 행사 주간을 표시하고 그 주에는 사용량을 1.5배로 잡았습니다',
  '버터처럼 유통기한이 짧은 재료는 최대 주문량을 따로 정했습니다',
  '이렇게 바꾼 뒤 금요일 정리 시간이 이십 분으로 줄었습니다',
  '버려지는 재료도 한 달에 약 15퍼센트 줄었습니다',
  '다음에는 판매 기록을 연결해 빵 종류별 생산량도 추천해 보려고 합니다',
  '작은 가게라도 기록부터 시작하면 자동화할 수 있다는 점이 오늘의 요점입니다',
]
const SEGMENT_SECONDS = 7.5
const synthSegments = SYNTH_SENTENCES.map((text, index) => ({
  start: index * SEGMENT_SECONDS,
  end: (index + 1) * SEGMENT_SECONDS - 0.3,
  text,
}))

const isEngineReady = await hasSummaryModel()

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

describe.skipIf(!isEngineReady)('엔진 시험: yt2script 요약 실행기(실제 Ollama·gemma4:12b)', () => {
  it(
    '합성 전사를 요약해 요약 결과 계약을 통과하는 결과를 complete로 한 번 보내고 작업 폴더를 지운다(끝난 뒤 실행 중 모델은 기록만)',
    async () => {
      const runner = await createRunner()
      const startedAt = Date.now()
      await runner.run(createLease(), new AbortController().signal)
      const elapsedMs = Date.now() - startedAt

      expect(complete).toHaveBeenCalledTimes(1)
      const request = complete.mock.calls[0][1] as CompleteRequest
      expect(request.digest).toBe(resultDigest(request.result))
      const parsed = summaryResultSchema.parse(request.result)
      expect(parsed.model).toBe(SUMMARY_MODEL)
      expect(readdirSync(scratchRoot)).toEqual([])
      // 모델을 내리는 것은 이 실행기의 계약이 아니다(keep_alive 제어는 범위 밖). 관측값만 남긴다
      const loaded = await waitForUnload()
      console.log(
        `엔진 요약: attempts=${parsed.attempts}, keyPoints=${parsed.keyPoints.length}, details=${parsed.details.length}, 소요=${elapsedMs}ms, 종료 뒤 실행 중 모델=[${loaded.join(', ')}]`,
      )
    },
    TEST_TIMEOUT_MS,
  )

  it(
    '요약 도중 종료 신호를 받으면 자식을 끝내 자손이 남지 않고 complete 없이 오류를 던진다(그 뒤 실행 중 모델은 기록만)',
    async () => {
      const runner = await createRunner()
      const shutdown = new AbortController()
      const running = runner.run(createLease(), shutdown.signal)
      // 모델이 실행 목록에 오르고 생성이 진행되는 동안 종료 신호를 보낸다
      await waitForLoaded()
      await new Promise((resolve) => setTimeout(resolve, GENERATION_WAIT_MS))
      const descendants = listJobDescendants()
      shutdown.abort()

      await expect(running).rejects.toThrow('종료 신호')
      expect(complete).not.toHaveBeenCalled()
      await expectProcessesGone(descendants)
      expect(listJobDescendants()).toEqual([])
      expect(readdirSync(scratchRoot)).toEqual([])
      console.log(
        `엔진 요약 종료: 종료 전 자손 ${descendants.length}개, 잔여 0, 종료 직후 실행 중 모델=[${(await listRunningModels()).join(', ')}]`,
      )
    },
    TEST_TIMEOUT_MS,
  )
})

/** 실제 JobModule로 yt2script 실행기를 조립한다(api는 가짜, 자식 환경의 HOME·TMPDIR은 시험 임시 폴더) */
async function createRunner(): Promise<ChildProcessJobRunner> {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: dir,
    TMPDIR: dir,
    LANG: process.env.LANG ?? 'C.UTF-8',
  }
  const child = {
    whisperModelsDir: dir,
    audioCacheDir: path.join(dir, 'audio-cache'),
    summaryContextLength: CONTEXT_LENGTH,
    env,
  }
  const moduleRef = await Test.createTestingModule({ imports: [JobModule] })
    .overrideProvider(WORKER_CONFIG)
    .useValue({ child, scratchRoot })
    .overrideProvider(JobApiClient)
    .useValue({ heartbeat: vi.fn(), complete })
    .compile()
  const runner = moduleRef.get<ChildProcessJobRunner>(JOB_RUNNER)
  await runner.onModuleInit()
  return runner
}

function createLease(): ClaimGranted {
  const transcribeParams = { videoId: VIDEO_ID, whisperModel: 'large-v3' }
  return {
    jobKey: summarizeJobKey({ ...transcribeParams, summaryModel: SUMMARY_MODEL }),
    generation: 1,
    leaseEpoch: 1,
    leaseToken: LEASE_TOKEN,
    leaseExpiresAt: new Date(Date.now() + LEASE_MS).toISOString(),
    deadlineAt: new Date(Date.now() + DEADLINE_MS).toISOString(),
    videoId: VIDEO_ID,
    kind: 'summarize',
    params: {
      videoId: VIDEO_ID,
      transcriptJobKey: transcribeJobKey(transcribeParams),
      summaryModel: SUMMARY_MODEL,
    },
    input: { title: '합성 강의: 동네 빵집 재고 관리 자동화', segments: synthSegments },
  }
}

/** Ollama에 닿고 gemma4:12b가 설치돼 있으면 true(목록 조회만) */
async function hasSummaryModel(): Promise<boolean> {
  try {
    return (await listOllamaModels()).includes(SUMMARY_MODEL)
  } catch {
    return false
  }
}

/** Ollama가 지금 메모리에 올린 모델 이름(`ollama ps`와 같은 /api/ps) */
async function listRunningModels(): Promise<string[]> {
  const response = await fetch(new URL('/api/ps', OLLAMA_URL))
  const body = (await response.json()) as { models: { name: string }[] }
  return body.models.map((model) => model.name)
}

async function waitForLoaded(): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS
  while (!(await listRunningModels()).includes(SUMMARY_MODEL)) {
    if (Date.now() > deadline) throw new Error(`${SUMMARY_MODEL}이 실행 목록에 오르지 않았습니다.`)
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}

/** 모델이 실행 목록에서 빠질 때까지(최대 UNLOAD_TIMEOUT_MS) 기다리고 마지막 목록을 돌려준다 */
async function waitForUnload(): Promise<string[]> {
  const deadline = Date.now() + UNLOAD_TIMEOUT_MS
  let loaded = await listRunningModels()
  while (loaded.includes(SUMMARY_MODEL) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
    loaded = await listRunningModels()
  }
  return loaded
}

/** 기록한 프로세스가 모두 사라질 때까지 기다린다(pid 재사용은 명령으로 거른다) */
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

/** 이 시험 프로세스의 자손(잡 자식과 그 자손). 조회에 쓰는 ps 자신은 뺀다 */
function listJobDescendants(): ProcessRow[] {
  return collectDescendants(listProcesses(), process.pid).filter(
    (row) => !row.command.startsWith('ps '),
  )
}

function collectDescendants(rows: ProcessRow[], parent: number): ProcessRow[] {
  return rows
    .filter((row) => row.ppid === parent)
    .flatMap((row) => [row, ...collectDescendants(rows, row.pid)])
}

function listProcesses(): ProcessRow[] {
  const output = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
  return output
    .split('\n')
    .map((line) => line.trim().split(WHITESPACE_PATTERN))
    .filter((fields) => fields.length >= 3)
    .map(([pid, ppid, ...command]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      command: command.join(' '),
    }))
}
