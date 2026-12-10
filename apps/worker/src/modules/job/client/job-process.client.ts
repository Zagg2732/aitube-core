// 잡 실행기(JobRunner): 잡마다 자식 프로세스를 별도 프로세스 그룹으로 띄우고 감독한다.
// 감독 규칙(heartbeat·deadline·그룹 종료)은 docs/standards/backend-structure.md §12가 정본이다.
import { fork } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type ClaimGranted, HEARTBEAT_INTERVAL_DIVISOR } from '@aitube/job-contracts'
import { Inject, Injectable, Logger } from '@nestjs/common'
import type { JobRunner } from '../job.service.js'
import { JobApiClient } from './job-api.client.js'

type ChildExit = [code: number | null, signal: NodeJS.Signals | null]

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
  ) {}

  /** 자식이 코드 0으로 끝나면 반환하고, 그 밖의 종료(비0·신호·deadline)는 던진다 */
  async run(lease: ClaimGranted): Promise<void> {
    const label = `job=${lease.jobKey} g${lease.generation}`
    // detached: 자식이 새 프로세스 그룹의 리더가 되어 손자까지 kill(-pid) 한 번으로 끝낼 수 있다
    const child = fork(this.entry, { detached: true })
    // 기동 실패(EAGAIN 등)는 'error'로 와서 여기서 던진다
    await once(child, 'spawn')
    // spawn 이벤트 뒤에는 pid가 있다(Node 타입만 number | undefined)
    const pid = child.pid as number
    const exited = once(child, 'exit') as Promise<ChildExit>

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

    if (isDeadlineExceeded) throw new Error(`${label}: deadline 초과로 종료`)
    if (code !== 0) {
      this.#logger.warn(`${label}: 자식 종료(코드 ${code}, 신호 ${signal})`)
      throw new Error(`${label}: 자식이 코드 ${code}, 신호 ${signal}로 끝남`)
    }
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

/** 프로세스 그룹 전체에 신호를 보낸다. 그룹이 이미 모두 끝났으면(ESRCH) 할 일이 없다 */
function signalProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}
