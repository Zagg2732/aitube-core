// 잡 자식 트리 종료의 플랫폼 분기(planTreeKill): macOS는 프로세스 그룹 신호, Windows는 taskkill /T(유예)·/T /F(강제).
// 실제 그룹 종료(macOS)는 job-process.client.test.ts의 감독 시험이 실제 프로세스로 확인한다.
import { describe, expect, it } from 'vitest'
import {
  planTreeKill,
  type TreeKillMode,
  type TreeKillPlan,
} from '../../../src/modules/job/client/process-tree-kill.js'

const PID = 4321

describe('자식 트리 종료 방법(planTreeKill)', () => {
  it.each<[NodeJS.Platform, TreeKillMode, TreeKillPlan]>([
    ['darwin', 'graceful', { method: 'group-signal', pid: PID, signal: 'SIGTERM' }],
    ['darwin', 'force', { method: 'group-signal', pid: PID, signal: 'SIGKILL' }],
    ['win32', 'graceful', { method: 'taskkill', args: ['/PID', '4321', '/T'] }],
    ['win32', 'force', { method: 'taskkill', args: ['/PID', '4321', '/T', '/F'] }],
  ])('%s %s 종료는 %j다', (platform, mode, plan) => {
    expect(planTreeKill(PID, mode, platform)).toEqual(plan)
  })
})
