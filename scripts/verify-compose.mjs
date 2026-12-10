// infra/compose.yaml 검증(npm run verify:compose): 개발 스택(aitube)과 분리된, 실행마다 고유한 Compose 프로젝트를 빈 포트·새 볼륨으로 띄워 검사한다.
// 격리·정리·신호 처리는 isolated-stack.mjs가 맡는다.
import { findFreePort, runIsolatedVerify } from './isolated-stack.mjs'

const REDIS_POLICY_KEYS = ['appendonly', 'appendfsync', 'maxmemory-policy']
const LOOPBACK_PREFIX = '127.0.0.1:'

await runIsolatedVerify({
  kind: 'compose',
  env: {
    AITUBE_PG_PORT: await findFreePort(),
    AITUBE_REDIS_PORT: await findFreePort(),
    AITUBE_MONGO_PORT: await findFreePort(),
  },
  steps: ({ compose, psql }) => {
    function redis(...args) {
      return compose('exec', '-T', 'redis', 'redis-cli', ...args)
    }
    return [
      [
        '(0) 전체 서비스 기동(healthy)',
        async () => {
          await compose('up', '-d', '--wait')
          return [true, 'postgres·redis·mongo']
        },
      ],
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
          for (const key of REDIS_POLICY_KEYS) {
            values.push((await redis('CONFIG', 'GET', key)).split('\n')[1])
          }
          return [values.join('/') === 'yes/everysec/noeviction', values.join('/')]
        },
      ],
      [
        '(c) 재기동 후 PG 행·Redis 키 유지',
        async () => {
          await psql(
            "CREATE TABLE verify_persist (v text); INSERT INTO verify_persist VALUES ('ok')",
          )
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
          return [
            bindings.every((binding) => binding.startsWith(LOOPBACK_PREFIX)),
            bindings.join(' '),
          ]
        },
      ],
    ]
  },
})
