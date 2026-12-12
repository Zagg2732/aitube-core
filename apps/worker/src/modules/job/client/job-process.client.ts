// 잡 실행기(JobRunner): 잡마다 자식 프로세스를 별도 프로세스 그룹으로 띄우고 감독한 뒤, 자식의 결과를 complete로,
// 영구 실패를 fail로 제출한다. 감독·제출 규칙(IPC·heartbeat·deadline·그룹 종료·complete·fail)은 docs/standards/backend-structure.md §12가 정본이다.
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type ClaimGranted,
  HEARTBEAT_INTERVAL_DIVISOR,
  type JobFailureStage,
  PERMANENT_FAILURE_KINDS,
  type PermanentFailureKind,
  resultDigest,
  type SummarizeJobInput,
  type SummarizeJobParams,
  type TranscribeJobParams,
} from '@aitube/job-contracts'
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import type { WorkerConfig } from '../../../common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../common/config/worker-config.module.js'
import type { JobRunner, JobRunOutcome } from '../job.service.js'
import { type CompleteResult, type FailResult, JobApiClient } from './job-api.client.js'
import { createJobScratchDir, prepareJobScratchRoot } from './job-scratch-dir.js'

type ChildExit = [code: number | null, signal: NodeJS.Signals | null]

/**
 * 부모 → 자식 IPC 메시지: 잡 실행에 필요한 값(요약 잡은 claim 응답의 실행 입력까지), 산출물을 쓸 작업 폴더(자식 cwd와 같다),
 * 실행기 설정(whisper 모델 폴더·오디오 캐시 폴더·요약 context 길이). lease 토큰·워커 토큰은 보내지 않는다
 */
export type JobChildRequest = (
  | { kind: 'transcribe'; params: TranscribeJobParams }
  | { kind: 'summarize'; params: SummarizeJobParams; input: SummarizeJobInput }
) & {
  videoId: string
  jobKey: string
  outputDir: string
  whisperModelsDir: string
  audioCacheDir: string
  summaryContextLength: number
}

/** 자식 → 부모 IPC 메시지(성공, 코드 0): 잡 종류의 결과 계약 형태 객체 하나 */
type JobChildResult = Record<string, unknown>

/**
 * 자식 → 부모 IPC 메시지(실패, 0이 아닌 코드): 실패 kind(yt2script 실패 kind 또는 unsupported-job)와 단계만.
 * 오류 메시지·도구 args·stderr·경로는 싣지 않는다. 분류할 수 없는 오류는 이 메시지 없이 끝난다
 */
export interface JobChildFailure {
  failure: { kind: string; stage: JobFailureStage | null }
}

/**
 * 자식 → 부모 IPC 메시지(진행, 0개 이상, 결과·실패보다 먼저): 부모가 로그 한 줄로 남긴다.
 * 단계 이름·경계 퍼센트·요청 순번·오디오 출처만 싣는다(경로·도구 출력·본문 없음). 고르는 규칙은 job-progress.ts
 */
export type JobProgress =
  | { type: 'stage'; stage: JobFailureStage }
  | { type: 'percent'; stage: JobFailureStage; percent: number }
  | { type: 'attempt'; stage: JobFailureStage; attempt: number; attempts: number }
  | { type: 'audio'; source: AudioSource }

/** 오디오를 어디서 얻었는지: 로컬 캐시 적중 또는 yt-dlp 다운로드 */
export type AudioSource = 'cache' | 'download'

export interface JobChildProgress {
  progress: JobProgress
}

/** fail로 기록할 영구 실패 */
interface PermanentFailure {
  kind: PermanentFailureKind
  stage: JobFailureStage | null
}

/** 자식 실행 결과: 결과 객체 또는 영구 실패(그 밖의 실패는 던진다) */
type ChildOutcome = { result: JobChildResult } | { failure: PermanentFailure }

/** complete가 영수증(200)이 아닌 결과 */
type CompleteFailure = Exclude<CompleteResult, { outcome: 'completed' }>

/** fail이 기록(200)이 아닌 결과 */
type FailFailure = Exclude<FailResult, { outcome: 'recorded' }>

/** 자식 진입점(절대 경로) DI 토큰: 시험은 fixture로 바꾼다 */
export const JOB_CHILD_ENTRY = Symbol('JOB_CHILD_ENTRY')

/**
 * 빌드된 자식 진입점. src(시험)와 dist(운영) 어디서 읽어도 apps/worker를 기준으로 dist를 가리킨다
 * (readWorkerVersion과 같은 방식): 자식은 node가 바로 실행하는 빌드 결과여야 한다.
 */
export const DEFAULT_JOB_CHILD_ENTRY = path.resolve(
  import.meta.dirname,
  '../../../../dist/modules/job/client/job-child.js',
)

/** deadline·종료 신호에 SIGTERM을 보낸 뒤 SIGKILL까지 기다리는 시간(ms) */
export const TERMINATE_GRACE_MS = 5000

@Injectable()
export class ChildProcessJobRunner implements JobRunner, OnModuleInit {
  readonly #logger = new Logger('JobRunner')
  /** 해석한 작업 폴더 루트: onModuleInit이 정한다 */
  #scratchRoot = ''

  constructor(
    private readonly api: JobApiClient,
    @Inject(JOB_CHILD_ENTRY) private readonly entry: string,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  /** onModuleInit은 큐 소비 시작(onApplicationBootstrap)보다 먼저 끝난다: 첫 잡 전에 루트가 준비된다 */
  async onModuleInit(): Promise<void> {
    const { root, removedCount } = await prepareJobScratchRoot(this.config.scratchRoot)
    this.#scratchRoot = root
    if (removedCount > 0) this.#logger.log(`이전 실행의 작업 폴더 ${removedCount}개 정리`)
  }

  /**
   * 잡 작업 폴더를 만들어 자식에 주고, 자식이 코드 0으로 끝나 결과를 돌려주고 complete가 200이면 completed를,
   * 자식이 영구 실패를 알리고 끝나 fail이 200이면 failed를 반환한다.
   * 그 밖(영구가 아닌 실패·신호·deadline·종료 신호·complete·fail 비200)은 던진다. 작업 폴더는 어느 쪽이든 끝에 지운다.
   */
  async run(lease: ClaimGranted, signal: AbortSignal): Promise<JobRunOutcome> {
    const label = `job=${lease.jobKey} g${lease.generation}`
    const outputDir = await createJobScratchDir(this.#scratchRoot, lease)
    try {
      const outcome = await this.#runChild(lease, label, outputDir, signal)
      if ('failure' in outcome) {
        await this.#submitFailure(lease, label, outcome.failure)
        return 'failed'
      }
      await this.#submitResult(lease, label, outcome.result)
      return 'completed'
    } finally {
      await rm(outputDir, { recursive: true, force: true }).catch((error) =>
        this.#logger.warn(
          `${label}: 작업 폴더 삭제 실패(${(error as NodeJS.ErrnoException).code})`,
        ),
      )
    }
  }

  /** 자식을 감독해 결과나 영구 실패를 돌려준다. deadline·종료 신호면 프로세스 그룹을 끝내고 던진다 */
  async #runChild(
    lease: ClaimGranted,
    label: string,
    outputDir: string,
    signal: AbortSignal,
  ): Promise<ChildOutcome> {
    const { whisperModelsDir, audioCacheDir, summaryContextLength, env } = this.config.child
    // detached: 자식이 새 프로세스 그룹의 리더가 되어 손자까지 kill(-pid) 한 번으로 끝낼 수 있다
    // execArgv: []: 부모의 Node 시작 옵션(--env-file 등)이 자식에서 비밀을 다시 읽지 않게 물려주지 않는다
    const child = fork(this.entry, [], {
      cwd: outputDir,
      detached: true,
      env,
      execArgv: [],
    })
    let message: JobChildResult | JobChildFailure | undefined
    child.on('message', (received: JobChildResult | JobChildFailure | JobChildProgress) => {
      if (isJobChildProgress(received)) {
        this.#logger.log(`${label}: ${describeProgress(received.progress)}`)
        return
      }
      message = received
    })
    // 기동 실패(EAGAIN 등)는 'error'로 와서 여기서 던진다
    await once(child, 'spawn')
    // spawn 이벤트 뒤에는 pid가 있다(Node 타입만 number | undefined)
    const pid = child.pid as number
    const exited = once(child, 'exit') as Promise<ChildExit>
    // 'close'는 IPC 채널까지 닫힌 뒤라 자식이 보낸 결과 메시지를 모두 받은 시점이다
    const closed = once(child, 'close')
    // lease의 kind·params 대응은 claimGrantedSchema가 보장한다(필드를 하나씩 옮기면 TS가 그 대응을 잃는다)
    const request = {
      kind: lease.kind,
      params: lease.params,
      // 요약 잡만 실행 입력이 있다(transcribe의 undefined는 IPC JSON 직렬화에서 빠진다)
      input: lease.kind === 'summarize' ? lease.input : undefined,
      videoId: lease.videoId,
      jobKey: lease.jobKey,
      outputDir,
      whisperModelsDir,
      audioCacheDir,
      summaryContextLength,
    } as JobChildRequest
    // 자식이 메시지를 읽기 전에 끝나면 전송이 실패한다. 그 결과는 종료 코드로 판정하므로 전송 오류는 버린다
    child.send(request, () => {})

    // 자식이 끝나면 abort해 heartbeat와 종료 신호 리스너를 함께 멈춘다
    const supervision = new AbortController()
    // 멈추면 대기 중인 sleep이 AbortError로 끝난다(heartbeat 실패는 #sendHeartbeat가 이미 삼킨다)
    void this.#sendHeartbeats(lease, label, supervision.signal).catch(() => {})
    const logger = this.#logger
    let stopCause: string | undefined
    let killTimer: NodeJS.Timeout | undefined
    // deadline과 종료 신호가 겹치면 먼저 온 것 하나만 SIGTERM → 유예 → SIGKILL을 시작한다
    function terminateGroup(cause: string): void {
      if (stopCause) return
      stopCause = cause
      logger.warn(`${label}: ${cause}, 프로세스 그룹 종료`)
      signalProcessGroup(pid, 'SIGTERM')
      killTimer = setTimeout(() => signalProcessGroup(pid, 'SIGKILL'), TERMINATE_GRACE_MS)
    }
    const deadlineTimer = setTimeout(
      () => terminateGroup('deadline 초과'),
      Date.parse(lease.deadlineAt) - Date.now(),
    )
    // 종료 신호가 claim·자식 기동 중에 왔으면 이미 abort된 상태라 'abort' 이벤트가 다시 오지 않는다
    if (signal.aborted) terminateGroup('종료 신호')
    signal.addEventListener('abort', () => terminateGroup('종료 신호'), {
      once: true,
      signal: supervision.signal,
    })

    const [code, exitSignal] = await exited
    clearTimeout(deadlineTimer)
    clearTimeout(killTimer)
    supervision.abort()
    // 자식이 끝나도 손자(whisper-cli·yt-dlp 등)가 남을 수 있다: 자식이 죽었거나 SIGTERM만 받고 버틴 경우
    signalProcessGroup(pid, 'SIGKILL')
    await closed

    if (stopCause) throw new Error(`${label}: ${stopCause}로 종료`)
    if (code !== 0) {
      // 0이 아닌 종료의 메시지는 자식이 보낸 실패 kind·단계다(코드 0일 때만 결과 객체)
      const failure = (message as JobChildFailure | undefined)?.failure
      if (failure && isPermanentFailureKind(failure.kind)) {
        return { failure: { kind: failure.kind, stage: failure.stage } }
      }
      const detail = failure ? ` kind=${failure.kind} stage=${failure.stage ?? '없음'}` : ''
      this.#logger.warn(`${label}: 자식 종료(코드 ${code}, 신호 ${exitSignal})${detail}`)
      throw new Error(`${label}: 자식이 코드 ${code}, 신호 ${exitSignal}로 끝남`)
    }
    if (!message) throw new Error(`${label}: 자식이 결과 없이 끝남`)
    return { result: message as JobChildResult }
  }

  /** digest를 계산해 complete를 보낸다. 200(영수증)만 정상이고 그 밖은 던져 잡을 미룬다(다음 claim이 판정) */
  async #submitResult(lease: ClaimGranted, label: string, result: JobChildResult): Promise<void> {
    const completion = await this.api.complete(lease.jobKey, {
      generation: lease.generation,
      leaseEpoch: lease.leaseEpoch,
      leaseToken: lease.leaseToken,
      digest: resultDigest(result),
      result,
    })
    if (completion.outcome === 'completed') return
    this.#logger.warn(`${label}: complete ${describeCompletion(completion)}`)
    throw new Error(`${label}: complete ${completion.outcome}`)
  }

  /** 영구 실패를 fail로 기록한다. 200만 정상이고 그 밖은 던져 잡을 미룬다(다음 claim이 판정, 시도 상한에서 끝난다) */
  async #submitFailure(
    lease: ClaimGranted,
    label: string,
    failure: PermanentFailure,
  ): Promise<void> {
    const recorded = await this.api.fail(lease.jobKey, {
      generation: lease.generation,
      leaseEpoch: lease.leaseEpoch,
      leaseToken: lease.leaseToken,
      kind: failure.kind,
      stage: failure.stage,
    })
    const detail = `kind=${failure.kind} stage=${failure.stage ?? '없음'}`
    if (recorded.outcome === 'recorded') {
      this.#logger.warn(`${label}: 영구 실패 기록(${detail})`)
      return
    }
    this.#logger.warn(`${label}: fail ${describeFailResult(recorded)}(${detail})`)
    throw new Error(`${label}: fail ${recorded.outcome}`)
  }

  /** 계약 권장 간격(claim 때 lease 남은 시간 / 3)마다 heartbeat. 앞 요청이 끝난 뒤 다음 간격을 센다 */
  async #sendHeartbeats(lease: ClaimGranted, label: string, stop: AbortSignal): Promise<void> {
    const intervalMs = (Date.parse(lease.leaseExpiresAt) - Date.now()) / HEARTBEAT_INTERVAL_DIVISOR
    for (;;) {
      await sleep(intervalMs, undefined, { signal: stop })
      await this.#sendHeartbeat(lease, label)
    }
  }

  /** 결과에 따른 분기는 두지 않는다(lease를 잃어도 deadline까지 돈다). 실패는 경고만 남긴다 */
  async #sendHeartbeat(lease: ClaimGranted, label: string): Promise<void> {
    try {
      const result = await this.api.heartbeat(lease.jobKey, lease)
      if (result.outcome !== 'extended') {
        this.#logger.warn(`${label}: heartbeat ${result.outcome}`)
      }
    } catch (error) {
      this.#logger.warn(`${label}: heartbeat api 클라이언트 오류(${(error as Error).message})`)
    }
  }
}

/** 결과 객체는 계약 필드만 있어 progress 키가 없다 */
function isJobChildProgress(
  message: JobChildResult | JobChildFailure | JobChildProgress,
): message is JobChildProgress {
  return 'progress' in message
}

/** 로그용 진행 한 줄 */
function describeProgress(progress: JobProgress): string {
  switch (progress.type) {
    case 'stage':
      return `단계 ${progress.stage}`
    case 'percent':
      return `${progress.stage} ${progress.percent}%`
    case 'attempt':
      return `${progress.stage} 요청 ${progress.attempt}/${progress.attempts}`
    case 'audio':
      return progress.source === 'cache'
        ? '단계 download-audio(캐시 적중)'
        : '단계 download-audio(캐시 없음, 다운로드)'
  }
}

/** 로그용 complete 결과: 결과 종류와 사유·원인만(토큰 없음) */
function describeCompletion(completion: CompleteFailure): string {
  if (completion.outcome === 'rejected') return `rejected(${completion.reason})`
  if (completion.outcome === 'unavailable') return `unavailable(${completion.cause})`
  return completion.outcome
}

/** 로그용 fail 결과: 결과 종류와 사유·원인만(토큰 없음) */
function describeFailResult(result: FailFailure): string {
  if (result.outcome === 'rejected') return `rejected(${result.reason})`
  if (result.outcome === 'unavailable') return `unavailable(${result.cause})`
  return result.outcome
}

/** 다시 실행해도 같은 결과인 실패인지(계약의 영구 실패 kind) */
function isPermanentFailureKind(kind: string): kind is PermanentFailureKind {
  return (PERMANENT_FAILURE_KINDS as readonly string[]).includes(kind)
}

/**
 * 프로세스 그룹 전체에 신호를 보낸다.
 * macOS는 그룹에 끝나는 중(exiting·zombie)인 프로세스만 남았을 때 EPERM을 돌려준다.
 * 실제 도구에서 SIGTERM 뒤 whisper-cli가 끝나는 동안 생기며, 타이머 콜백에서 던지면 워커가 죽는다
 */
function signalProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code !== 'ESRCH' && code !== 'EPERM') throw error
  }
}
