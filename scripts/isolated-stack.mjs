// 격리 Compose 검증 공용 실행기(verify-db.mjs·verify-queue.mjs·verify-lease.mjs·verify-completion.mjs). 개발 스택(aitube)과 분리된, 실행마다 고유한 Compose 프로젝트로
// 필요한 서비스만 띄우고 단계를 순서대로 실행한 뒤 정리한다.
// 정리(down -v)는 성공·실패·중단 신호(SIGINT·SIGTERM)와 무관하게 실행하고, 정리 실패나 잔여 리소스(컨테이너·볼륨·네트워크)는 exit 1로 반영한다.
// 신호를 받으면 진행 중인 자식(compose up 등 execFile, 단계가 띄운 spawn 프로세스 모두)에 신호를 전달해 종료를 기다린 뒤에 정리한다.
// 자식이 제한 시간 안에 끝나지 않으면 SIGKILL로 끝내고 종료를 확인한 뒤 정리한다(잔여 자식 0).
// 루트 .env.local은 읽지 않는다: 마이그레이션은 api를 빌드한 뒤 --env-file 없이 dist CLI(db:migrate)를 직접 실행하고, 이 실행 전용 환경만 넘긴다.
import { execFile, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const rootDir = fileURLToPath(new URL('..', import.meta.url))
export const composeFile = fileURLToPath(new URL('../infra/compose.yaml', import.meta.url))
const journal = JSON.parse(
  readFileSync(new URL('../apps/api/drizzle/meta/_journal.json', import.meta.url), 'utf8'),
)
/** 커밋된 마이그레이션 수 */
export const expectedMigrations = journal.entries.length

/** 127.0.0.1의 빈 임의 포트 */
export const freePort = () =>
  new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(String(port)))
    })
  })

/**
 * @param {object} options
 * @param {string} options.kind 프로젝트 이름 구분자(aitube-verify-<kind>-…)
 * @param {Record<string, string>} options.env 이 실행 전용 환경(사용자 셸 값을 덮어쓴다)
 * @param {(ctx: object) => Array<[string, () => Promise<[boolean, string]>]>} options.steps 단계 목록
 */
export async function runIsolatedVerify({ kind, env: overrides, steps: buildSteps }) {
  const projectName = `aitube-verify-${kind}-${Date.now()}-${process.pid}`
  // 테스트가 같은 격리 프로젝트의 서비스를 멈추고 다시 띄울 수 있게(Redis 장애 재현) 프로젝트 이름과 Compose 파일을 넘긴다
  const env = {
    ...process.env,
    ...overrides,
    AITUBE_TEST_COMPOSE_FILE: composeFile,
    AITUBE_TEST_COMPOSE_PROJECT: projectName,
  }

  /** 진행 중인 자식 프로세스와 그 종료 Promise(신호 처리에서 종료를 기다릴 때 사용). 종료(exit)하면 스스로 빠진다 */
  const children = new Map()
  let interrupted = false
  const track = (child) => {
    children.set(
      child,
      new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve()
        else child.once('exit', () => resolve())
      }),
    )
    child.once('exit', () => children.delete(child))
    return child
  }
  const exec = async (file, args) => {
    if (interrupted) throw new Error('중단 신호 수신 후라 실행하지 않음')
    const pending = run(file, args, { env, cwd: rootDir, encoding: 'utf8' })
    track(pending.child)
    return (await pending).stdout.trim()
  }
  /** 오래 도는 자식(예: 빌드된 서버 프로세스)을 이 실행 전용 환경으로 띄우고 신호·정리 경로에 등록한다 */
  const spawnTracked = (file, args, extraEnv = {}) => {
    if (interrupted) throw new Error('중단 신호 수신 후라 실행하지 않음')
    return track(
      spawn(file, args, {
        cwd: rootDir,
        env: { ...env, ...extraEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    )
  }
  /** 등록된 자식에 신호를 보내고 끝나기를 기다린다. 제한 시간을 넘기면 SIGKILL 후 종료를 확인한다 */
  const stopChildren = async (signal, graceMs = 15_000) => {
    for (const child of children.keys()) child.kill(signal)
    let timer
    const timedOut = await Promise.race([
      Promise.all(children.values()).then(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), graceMs)
      }),
    ])
    clearTimeout(timer)
    if (timedOut) {
      console.log(`자식 ${children.size}개가 ${graceMs}ms 안에 끝나지 않아 SIGKILL합니다.`)
      for (const child of children.keys()) child.kill('SIGKILL')
      await Promise.all(children.values())
    }
  }
  const docker = (...args) => exec('docker', args)
  const compose = (...args) => docker('compose', '-f', composeFile, '-p', projectName, ...args)
  const npm = (...args) => exec('npm', ['run', '--silent', ...args])
  /** 빌드된 api CLI(dist/cli.js)를 이 실행 전용 환경으로 실행한다(.env.local 미사용). 실패(exit ≠ 0)면 throw */
  const cli = (...args) => exec(process.execPath, ['apps/api/dist/cli.js', ...args])
  const migrate = () => cli('db:migrate')
  const psql = (sql) =>
    compose('exec', '-T', 'postgres', 'psql', '-U', 'aitube', '-d', 'aitube', '-tAc', sql)
  const appliedCount = async () =>
    Number(await psql('SELECT count(*) FROM drizzle.__drizzle_migrations'))

  // 같은 이름 리소스가 이미 있으면 남의 것을 지우지 않도록 아무것도 만들지 않고 중단
  const label = `label=com.docker.compose.project=${projectName}`
  const existing =
    (await docker('ps', '-aq', '--filter', label)) +
    (await docker('volume', 'ls', '-q', '--filter', label)) +
    (await docker('network', 'ls', '-q', '--filter', label))
  if (existing) {
    console.log(`FAIL 프로젝트 ${projectName} 리소스가 이미 있어 중단합니다(정리하지 않음).`)
    process.exit(1)
  }

  const remaining = async () =>
    [
      await run('docker', ['ps', '-aq', '--filter', label], { encoding: 'utf8' }),
      await run('docker', ['volume', 'ls', '-q', '--filter', label], { encoding: 'utf8' }),
      await run('docker', ['network', 'ls', '-q', '--filter', label], { encoding: 'utf8' }),
    ]
      .map(({ stdout }) => stdout.trim())
      .filter(Boolean)
      .join(' ')

  /** down -v 후 이 프로젝트 라벨의 컨테이너·볼륨·네트워크가 0개면 true. 한 번만 실행한다. */
  let cleanup
  const cleanUp = () => {
    cleanup ??= (async () => {
      try {
        await run(
          'docker',
          ['compose', '-f', composeFile, '-p', projectName, 'down', '-v', '--remove-orphans'],
          { env, encoding: 'utf8' },
        )
        const left = await remaining()
        if (left) {
          console.log(`FAIL 정리: ${projectName} 잔여 리소스 ${left}`)
          return false
        }
        console.log(`정리: ${projectName} 컨테이너·볼륨 삭제(down -v), 잔여 0`)
        return true
      } catch (error) {
        console.log(`FAIL 정리: ${error.stderr?.trim() || error.message}`)
        return false
      }
    })()
    return cleanup
  }

  /** 정리 결과까지 반영해 종료한다: 정리 실패면 exit 1, 신호를 받았으면 그 신호 코드 */
  let signalCode
  const finish = async (code) => {
    const cleaned = await cleanUp()
    process.exit(cleaned ? (signalCode ?? code) : 1)
  }

  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    process.on(signal, async () => {
      if (interrupted) return
      interrupted = true
      signalCode = code
      console.log(`${signal} 수신: 진행 중인 자식 ${children.size}개 종료를 기다린 뒤 정리합니다.`)
      await stopChildren(signal)
      console.log(`자식 종료 확인: 남은 자식 ${children.size}개`)
      await finish(code)
    })
  }

  const steps = buildSteps({
    projectName,
    env,
    compose,
    npm,
    migrate,
    cli,
    appliedCount,
    psql,
    spawnTracked,
  })
  let failed = false
  console.log(`프로젝트: ${projectName}`)
  try {
    for (const [name, step] of steps) {
      try {
        const [ok, detail] = await step()
        console.log(`${ok ? 'PASS' : 'FAIL'} ${name} (${detail})`)
        failed ||= !ok
      } catch (error) {
        console.log(
          `FAIL ${name}\n${[error.stdout, error.stderr].filter(Boolean).join('\n').trim() || error.message}`,
        )
        failed = true
      }
      if (failed || interrupted) break
    }
  } finally {
    // 신호 경로에서는 처리기가 자식 종료를 기다린 뒤 같은 정리·종료를 수행한다
    if (!interrupted) await finish(failed ? 1 : 0)
  }
}
