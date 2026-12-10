// 빌드된 워커(dist/main.js)를 자식 프로세스로 실제로 띄운다: 기동(작업 폴더 루트 생성)·로그 → SIGTERM·SIGINT → 정리 로그 후 코드 0.
// HOME을 임시 디렉터리로 바꿔 기본 env 파일 경로(<HOME>/.config/aitube-worker/env)도 함께 검증한다.
// 실제 사용자 홈은 읽거나 바꾸지 않는다. `npm run -w @aitube/worker test`는 pretest에서 먼저 빌드한다.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  makeTempDir,
  removeTempDir,
  SYNTH_REDIS_PASSWORD,
  SYNTH_TOKEN,
  validWorkerEnv,
  writeEnvFile,
} from '../support/worker-env.js'

interface Exit {
  code: number | null
  signal: NodeJS.Signals | null
}

interface Run {
  child: ChildProcess
  output: () => string
  exited: Promise<Exit>
}

const MAIN = path.resolve(import.meta.dirname, '../../dist/main.js')
const STARTED = '워커 기동: 버전 0.0.0, API 127.0.0.1:1, 큐 fresh'
const TIMEOUT_MS = 15_000
const POLL_INTERVAL_MS = 50

let home: string
let runs: ChildProcess[] = []

beforeAll(() => {
  if (!existsSync(MAIN))
    throw new Error('dist/main.js가 없습니다. 먼저 빌드하세요(npm run -w @aitube/worker build).')
})

beforeEach(() => {
  home = makeTempDir()
})

afterEach(() => {
  for (const child of runs)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  runs = []
  removeTempDir(home)
})

describe('빌드된 워커 프로세스(dist/main.js)', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)(
    '기본 경로의 0600 env 파일로 기동하고 %s를 받으면 종료 로그 후 코드 0으로 끝난다',
    async (signal) => {
      writeEnvFile(defaultEnvFile(), validWorkerEnv(path.join(home, 'scratch')), 0o600)
      const run = startWorker()
      await waitForOutput(run, STARTED)
      run.child.kill(signal)
      expect(await run.exited).toEqual({ code: 0, signal: null })
      expect(run.output()).toContain(`워커 종료(${signal})`)
      expect(run.output()).not.toContain(SYNTH_TOKEN)
      expect(run.output()).not.toContain(SYNTH_REDIS_PASSWORD)
      // 기동은 없는 작업 폴더 루트를 0700으로 만든다
      expect(statSync(path.join(home, 'scratch')).mode & 0o777).toBe(0o700)
    },
    TIMEOUT_MS * 2,
  )

  it(
    'env 파일 권한이 0644면 기동하지 않고 0이 아닌 코드로 끝나며 출력에 토큰이 없다',
    async () => {
      writeEnvFile(defaultEnvFile(), validWorkerEnv(path.join(home, 'scratch')), 0o644)
      const run = startWorker()
      const result = await run.exited
      expect(result.code).not.toBe(0)
      expect(run.output()).toContain('WORKER_ENV_FILE 권한은 0600 이하여야 합니다')
      expect(run.output()).not.toContain('워커 기동')
      expect(run.output()).not.toContain(SYNTH_TOKEN)
      expect(run.output()).not.toContain(SYNTH_REDIS_PASSWORD)
    },
    TIMEOUT_MS,
  )
})

/** 최소 환경(PATH·HOME·NO_COLOR)으로 dist/main.js를 띄운다. 워커 변수는 env 파일에서만 온다 */
function startWorker(): Run {
  const child = spawn(process.execPath, [MAIN], {
    env: { PATH: process.env.PATH ?? '', HOME: home, NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  runs.push(child)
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

async function waitForOutput(run: Run, text: string): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS
  while (!run.output().includes(text)) {
    if (Date.now() > deadline || run.child.exitCode !== null) {
      throw new Error(`출력에 "${text}"가 없습니다:\n${run.output()}`)
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
}

function defaultEnvFile(): string {
  return path.join(home, '.config', 'aitube-worker', 'env')
}
