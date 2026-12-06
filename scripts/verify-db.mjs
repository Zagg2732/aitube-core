// DB 검증(Ticket 07a·07m): 개발 스택(aitube)과 분리된, 실행마다 고유한 Compose 프로젝트로 postgres·mongo만 띄운다.
// 순서: 기동(healthy 대기) → api 빌드 → 마이그레이션(dist CLI) → DB 테스트 → 마이그레이션 재실행이 no-op인지 확인 → 정리.
// 정리(down -v)는 성공·실패·중단 신호(SIGINT·SIGTERM)와 무관하게 실행하고, 정리 실패나 잔여 리소스는 exit 1로 반영한다.
// 신호를 받으면 진행 중인 자식(compose up 등)에 신호를 전달해 종료를 기다린 뒤에 정리한다.
// 루트 .env.local은 읽지 않는다: 마이그레이션은 api를 빌드한 뒤 --env-file 없이 dist CLI(db:migrate)를 직접 실행하고, 이 실행 전용 환경만 넘긴다.
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const rootDir = fileURLToPath(new URL('..', import.meta.url))
const composeFile = fileURLToPath(new URL('../infra/compose.yaml', import.meta.url))
const journal = JSON.parse(
  readFileSync(new URL('../apps/api/drizzle/meta/_journal.json', import.meta.url), 'utf8'),
)
const projectName = `aitube-verify-db-${Date.now()}-${process.pid}`

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(String(port)))
    })
  })

// 사용자 셸의 비밀번호·접속 URL 변수와 무관하게 이 실행 전용 값으로 고정
const pgPort = await freePort()
const mongoPort = await freePort()
const password = 'aitube_verify'
const env = {
  ...process.env,
  AITUBE_PG_PORT: pgPort,
  AITUBE_PG_PASSWORD: password,
  AITUBE_MONGO_PORT: mongoPort,
  AITUBE_MONGO_PASSWORD: password,
  DATABASE_URL: `postgres://aitube:${password}@127.0.0.1:${pgPort}/aitube`,
  MONGODB_URI: `mongodb://aitube:${password}@127.0.0.1:${mongoPort}/aitube?authSource=admin`,
}
// DB 테스트는 이 전용 변수가 있어야만 쿼리한다(사용자 개발 DB 기본값으로 붙지 않도록)
env.AITUBE_TEST_DATABASE_URL = env.DATABASE_URL
env.AITUBE_TEST_MONGODB_URI = env.MONGODB_URI

/** 진행 중인 자식 프로세스와 그 종료 Promise(신호 처리에서 종료를 기다릴 때 사용) */
const children = new Map()
let interrupted = false
const exec = async (file, args) => {
  if (interrupted) throw new Error('중단 신호 수신 후라 실행하지 않음')
  const pending = run(file, args, { env, cwd: rootDir, encoding: 'utf8' })
  children.set(pending.child, new Promise((resolve) => pending.child.once('close', resolve)))
  try {
    return (await pending).stdout.trim()
  } finally {
    children.delete(pending.child)
  }
}
const docker = (...args) => exec('docker', args)
const compose = (...args) => docker('compose', '-f', composeFile, '-p', projectName, ...args)
const npm = (...args) => exec('npm', ['run', '--silent', ...args])
const migrate = () => exec(process.execPath, ['apps/api/dist/cli.js', 'db:migrate'])
const psql = (sql) =>
  compose('exec', '-T', 'postgres', 'psql', '-U', 'aitube', '-d', 'aitube', '-tAc', sql)
const appliedCount = async () =>
  Number(await psql('SELECT count(*) FROM drizzle.__drizzle_migrations'))

// 같은 이름 리소스가 이미 있으면 남의 것을 지우지 않도록 아무것도 만들지 않고 중단
const label = `label=com.docker.compose.project=${projectName}`
const existing =
  (await docker('ps', '-aq', '--filter', label)) +
  (await docker('volume', 'ls', '-q', '--filter', label))
if (existing) {
  console.log(`FAIL 프로젝트 ${projectName} 리소스가 이미 있어 중단합니다(정리하지 않음).`)
  process.exit(1)
}

const remaining = async () =>
  [
    await run('docker', ['ps', '-aq', '--filter', label], { encoding: 'utf8' }),
    await run('docker', ['volume', 'ls', '-q', '--filter', label], { encoding: 'utf8' }),
  ]
    .map(({ stdout }) => stdout.trim())
    .filter(Boolean)
    .join(' ')

/** down -v 후 이 프로젝트 라벨의 컨테이너·볼륨이 0개면 true. 한 번만 실행한다. */
let cleanup
const cleanUp = () => {
  cleanup ??= (async () => {
    try {
      await run(
        'docker',
        ['compose', '-f', composeFile, '-p', projectName, 'down', '-v', '--remove-orphans'],
        {
          env,
          encoding: 'utf8',
        },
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
    for (const child of children.keys()) child.kill(signal)
    await Promise.all(children.values())
    await finish(code)
  })
}

const expected = journal.entries.length
const steps = [
  [
    '(1) postgres·mongo 기동(healthy)',
    async () => {
      await compose('up', '-d', '--wait', 'postgres', 'mongo')
      return [true, `pg 127.0.0.1:${pgPort}, mongo 127.0.0.1:${mongoPort}`]
    },
  ],
  [
    '(2) api 빌드(dist/cli.js)',
    async () => {
      await npm('-w', '@aitube/api', 'build')
      return [true, 'nest build']
    },
  ],
  [
    '(3) 마이그레이션 적용(dist/cli.js db:migrate)',
    async () => {
      await migrate()
      const count = await appliedCount()
      return [count === expected, `적용 ${count}/${expected}`]
    },
  ],
  [
    '(4) DB 테스트(test/db)',
    async () => {
      const output = await npm('-w', '@aitube/api', 'test:db')
      const summary = output.match(/Tests\s+.*$/m)?.[0] ?? '요약 없음'
      return [true, summary.replace(/\s+/g, ' ')]
    },
  ],
  [
    '(5) 마이그레이션 재실행 no-op(dist/cli.js db:migrate)',
    async () => {
      await migrate()
      const count = await appliedCount()
      return [count === expected, `적용 ${count}/${expected}`]
    },
  ],
]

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
