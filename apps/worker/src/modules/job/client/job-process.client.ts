// 잡 실행기(JobRunner): 잡마다 자식 프로세스를 별도 프로세스 그룹으로 띄우고 감독한 뒤, 자식의 결과를 complete로 제출한다.
// 감독·제출 규칙(IPC·heartbeat·deadline·그룹 종료·complete)은 docs/standards/backend-structure.md §12가 정본이다.
import { fork } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type ClaimGranted,
  HEARTBEAT_INTERVAL_DIVISOR,
  resultDigest,
  type SummarizeJobParams,
  type TranscribeJobParams,
} from '@aitube/job-contracts'
import { Inject, Injectable, Logger } from '@nestjs/common'
import type { WorkerConfig } from '../../../common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../common/config/worker-config.module.js'
import type { JobRunner } from '../job.service.js'
import { type CompleteResult, JobApiClient } from './job-api.client.js'

type ChildExit = [code: number | null, signal: NodeJS.Signals | null]

/** 부모 → 자식 IPC 메시지: 잡 실행에 필요한 값만(lease 토큰·워커 토큰은 자식에 보내지 않는다) */
export type JobChildRequest =
  | { kind: 'transcribe'; params: TranscribeJobParams; videoId: string; jobKey: string }
  | { kind: 'summarize'; params: SummarizeJobParams; videoId: string; jobKey: string }

/** 자식 → 부모 IPC 메시지: 잡 종류의 결과 계약 형태 객체 하나 */
type JobChildResult = Record<string, unknown>

/** complete가 영수증(200)이 아닌 결과 */
type CompleteFailure = Exclude<CompleteResult, { outcome: 'completed' }>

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

/** deadline에 SIGTERM을 보낸 뒤 SIGKILL까지 기다리는 시간(ms) */
export const TERMINATE_GRACE_MS = 5000

@Injectable()
export class ChildProcessJobRunner implements JobRunner {
  readonly #logger = new Logger('JobRunner')

  constructor(
    private readonly api: JobApiClient,
    @Inject(JOB_CHILD_ENTRY) private readonly entry: string,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  /** 자식이 코드 0으로 끝나 결과를 돌려주고 complete가 200이면 반환한다. 그 밖(비0·신호·deadline·complete 비200)은 던진다 */
  async run(lease: ClaimGranted): Promise<void> {
    const label = `job=${lease.jobKey} g${lease.generation}`
    const { executor, env } = this.config.child
    // detached: 자식이 새 프로세스 그룹의 리더가 되어 손자까지 kill(-pid) 한 번으로 끝낼 수 있다
    // execArgv: []: 부모의 Node 시작 옵션(--env-file 등)이 자식에서 비밀을 다시 읽지 않게 물려주지 않는다
    const child = fork(this.entry, executor ? [executor] : [], {
      detached: true,
      env,
      execArgv: [],
    })
    let result: JobChildResult | undefined
    child.once('message', (message: JobChildResult) => {
      result = message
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
      videoId: lease.videoId,
      jobKey: lease.jobKey,
    } as JobChildRequest
    // 자식이 메시지를 읽기 전에 끝나면 전송이 실패한다. 그 결과는 종료 코드로 판정하므로 전송 오류는 버린다
    child.send(request, () => {})

    const stopHeartbeats = new AbortController()
    // 멈추면 대기 중인 sleep이 AbortError로 끝난다(heartbeat 실패는 #sendHeartbeat가 이미 삼킨다)
    void this.#sendHeartbeats(lease, label, stopHeartbeats.signal).catch(() => {})
    let killTimer: NodeJS.Timeout | undefined
    let isDeadlineExceeded = false
    const deadlineTimer = setTimeout(() => {
      isDeadlineExceeded = true
      this.#logger.warn(`${label}: deadline 초과, 프로세스 그룹 종료`)
      signalProcessGroup(pid, 'SIGTERM')
      killTimer = setTimeout(() => signalProcessGroup(pid, 'SIGKILL'), TERMINATE_GRACE_MS)
    }, Date.parse(lease.deadlineAt) - Date.now())

    const [code, signal] = await exited
    clearTimeout(deadlineTimer)
    clearTimeout(killTimer)
    stopHeartbeats.abort()
    // 자식이 끝나도 손자(whisper-cli·yt-dlp 등)가 남을 수 있다: 자식이 죽었거나 SIGTERM만 받고 버틴 경우
    signalProcessGroup(pid, 'SIGKILL')
    await closed

    if (isDeadlineExceeded) throw new Error(`${label}: deadline 초과로 종료`)
    if (code !== 0) {
      this.#logger.warn(`${label}: 자식 종료(코드 ${code}, 신호 ${signal})`)
      throw new Error(`${label}: 자식이 코드 ${code}, 신호 ${signal}로 끝남`)
    }
    if (!result) throw new Error(`${label}: 자식이 결과 없이 끝남`)
    await this.#submitResult(lease, label, result)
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

/** 로그용 complete 결과: 결과 종류와 사유·원인만(토큰 없음) */
function describeCompletion(completion: CompleteFailure): string {
  if (completion.outcome === 'rejected') return `rejected(${completion.reason})`
  if (completion.outcome === 'unavailable') return `unavailable(${completion.cause})`
  return completion.outcome
}

/** 프로세스 그룹 전체에 신호를 보낸다. 그룹이 이미 모두 끝났으면(ESRCH) 할 일이 없다 */
function signalProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}
