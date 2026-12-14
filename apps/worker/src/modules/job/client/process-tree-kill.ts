// 잡 자식 트리 종료의 플랫폼 분기(유일한 위치). 감독 절차(유예 → 강제, 시점)는 job-process.client.ts가 공유한다.
// - macOS·Linux: 자식은 새 프로세스 그룹의 리더라 그룹 신호 한 번(process.kill(-pid))으로 손자까지 끝난다
// - Windows: 프로세스 그룹·POSIX 신호가 없어 taskkill /T(자식 트리)로 끝낸다. 유예는 /F 없이, 강제는 /F
import { execFile } from 'node:child_process'

/** 유예 종료(SIGTERM·taskkill) 또는 강제 종료(SIGKILL·taskkill /F) */
export type TreeKillMode = 'graceful' | 'force'

/** 플랫폼별 트리 종료 방법 */
export type TreeKillPlan =
  | { method: 'group-signal'; pid: number; signal: NodeJS.Signals }
  | { method: 'taskkill'; args: string[] }

/** Windows 트리 종료 명령(시스템 기본 PATH의 System32) */
const TASKKILL_COMMAND = 'taskkill'

/** 트리 종료 방법을 고른다(시험은 platform을 주입한다) */
export function planTreeKill(
  pid: number,
  mode: TreeKillMode,
  platform: NodeJS.Platform = process.platform,
): TreeKillPlan {
  if (platform === 'win32') {
    const args = ['/PID', String(pid), '/T']
    return { method: 'taskkill', args: mode === 'force' ? [...args, '/F'] : args }
  }
  return { method: 'group-signal', pid, signal: mode === 'force' ? 'SIGKILL' : 'SIGTERM' }
}

/**
 * 자식 트리 전체를 끝낸다. 대상이 이미 없으면 조용히 넘어간다(타이머 콜백에서 던지면 워커가 죽는다).
 * taskkill은 기다리지 않는다: 그룹 신호처럼 보내고 끝나며, 대상 없음(종료 코드 128)·콘솔 프로세스의 유예 거절은 무시한다
 */
export function killProcessTree(pid: number, mode: TreeKillMode): void {
  const plan = planTreeKill(pid, mode)
  if (plan.method === 'taskkill') {
    execFile(TASKKILL_COMMAND, plan.args, { windowsHide: true }, () => {})
    return
  }
  signalProcessGroup(plan.pid, plan.signal)
}

/**
 * 프로세스 그룹 전체에 신호를 보낸다.
 * macOS는 그룹에 끝나는 중(exiting·zombie)인 프로세스만 남았을 때 EPERM을 돌려준다.
 * 실제 도구에서 SIGTERM 뒤 whisper-cli가 끝나는 동안 생긴다
 */
function signalProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code !== 'ESRCH' && code !== 'EPERM') throw error
  }
}
