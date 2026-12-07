// infra/compose.yaml 검증: 개발 스택(aitube)과 분리된, 실행마다 고유한 Compose 프로젝트를 빈 포트·새 볼륨으로 띄워 검사한다.
// 정리(down -v)는 성공·실패·중단 신호(SIGINT·SIGTERM)와 무관하게 실행하고, 정리 실패나 잔여 리소스는 exit 1로 반영한다.
// 신호를 받으면 진행 중인 자식(compose up 등)에 신호를 전달해 종료를 기다린 뒤에 정리한다(verify-db.mjs와 같은 정리 계약).
// 새 의존성 없이 docker CLI만 호출한다(비동기 실행이라 신호 처리기가 검사 도중에도 동작한다).
import { execFile } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const composeFile = fileURLToPath(new URL('../infra/compose.yaml', import.meta.url))
const projectName = `aitube-verify-${Date.now()}-${process.pid}`

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(String(port)))
    })
  })

const env = {
  ...process.env,
  AITUBE_PG_PORT: await freePort(),
  AITUBE_REDIS_PORT: await freePort(),
  AITUBE_MONGO_PORT: await freePort(),
}

/** 진행 중인 자식 프로세스와 그 종료 Promise(신호 처리에서 종료를 기다릴 때 사용) */
const children = new Map()
let interrupted = false
const docker = async (...args) => {
  if (interrupted) throw new Error('중단 신호 수신 후라 실행하지 않음')
  const pending = run('docker', args, { env, encoding: 'utf8' })
  children.set(pending.child, new Promise((resolve) => pending.child.once('close', resolve)))
  try {
    return (await pending).stdout.trim()
  } finally {
    children.delete(pending.child)
  }
}
const compose = (...args) => docker('compose', '-f', composeFile, '-p', projectName, ...args)
const psql = (sql) =>
  compose('exec', '-T', 'postgres', 'psql', '-U', 'aitube', '-d', 'aitube', '-tAc', sql)
const redis = (...args) => compose('exec', '-T', 'redis', 'redis-cli', ...args)

// 같은 이름 리소스가 이미 있으면 남의 것을 지우지 않도록 아무것도 만들지 않고 중단
const label = `label=com.docker.compose.project=${projectName}`
const existing =
  (await docker('ps', '-aq', '--filter', label)) +
  (await docker('volume', 'ls', '-q', '--filter', label))
if (existing) {
  console.log(`FAIL 프로젝트 ${projectName} 리소스가 이미 있어 중단합니다(정리하지 않음).`)
  process.exit(1)
}

/** 이 프로젝트 라벨의 남은 컨테이너·볼륨·네트워크(신호 후에도 조회하도록 추적 없이 직접 실행) */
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
      console.log(`정리: ${projectName} 컨테이너·볼륨·네트워크 삭제(down -v), 잔여 0`)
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

const checks = [
  [
    '(a) 확장 vector·pg_trgm 설치',
    async () => {
      const names = await psql(
        "SELECT string_agg(extname, ',' ORDER BY extname) FROM pg_extension WHERE extname IN ('vector', 'pg_trgm')",
      )
      return [names === 'pg_trgm,vector', names]
    },
  ],
  [
    '(b) Redis appendonly/appendfsync/maxmemory-policy = yes/everysec/noeviction',
    async () => {
      const values = []
      for (const key of ['appendonly', 'appendfsync', 'maxmemory-policy']) {
        values.push((await redis('CONFIG', 'GET', key)).split('\n')[1])
      }
      return [values.join('/') === 'yes/everysec/noeviction', values.join('/')]
    },
  ],
  [
    '(c) 재기동 후 PG 행·Redis 키 유지',
    async () => {
      await psql("CREATE TABLE verify_persist (v text); INSERT INTO verify_persist VALUES ('ok')")
      await redis('SET', 'verify:persist', 'ok')
      await compose('restart')
      await compose('up', '-d', '--wait')
      const values = [
        await psql('SELECT v FROM verify_persist'),
        await redis('GET', 'verify:persist'),
      ]
      return [values.join('/') === 'ok/ok', values.join('/')]
    },
  ],
  [
    '(d) 호스트 바인딩이 모두 127.0.0.1',
    async () => {
      const bindings = [
        await compose('port', 'postgres', '5432'),
        await compose('port', 'redis', '6379'),
        await compose('port', 'mongo', '27017'),
      ]
      return [bindings.every((binding) => binding.startsWith('127.0.0.1:')), bindings.join(' ')]
    },
  ],
]

let failed = false
console.log(`프로젝트: ${projectName}`)
try {
  await compose('up', '-d', '--wait')
  for (const [name, check] of checks) {
    if (interrupted) break
    try {
      const [ok, detail] = await check()
      console.log(`${ok ? 'PASS' : 'FAIL'} ${name} (${detail})`)
      failed ||= !ok
    } catch (error) {
      console.log(`FAIL ${name} (${error.stderr?.trim() || error.message})`)
      failed = true
    }
  }
} catch (error) {
  // 신호로 끊긴 자식의 진행 로그는 생략한다
  console.log(
    `FAIL 기동 (${interrupted ? '중단 신호로 종료' : error.stderr?.trim() || error.message})`,
  )
  failed = true
} finally {
  // 신호 경로에서는 처리기가 자식 종료를 기다린 뒤 같은 정리·종료를 수행한다
  if (!interrupted) await finish(failed ? 1 : 0)
}
