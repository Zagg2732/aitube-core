// 큐 검증(npm run verify:queue): 실행마다 고유한 격리 Compose 프로젝트로 postgres·redis만 띄운다(임의 빈 포트).
// Redis는 verify:db에 없는 인프라라 별도 공용 명령으로 둔다(구조 정본 §9 T4).
// 순서: 기동 → api 빌드(dist/main.js·cli.js) → 마이그레이션 → api 큐 테스트(test/db/*.queue.test.ts) → 워커 큐 테스트(apps/worker test/queue/*.queue.test.ts, 빌드 포함) → 정리.
// 마이그레이션 재실행 no-op은 verify:db가 본다.
// 격리·정리·신호 처리는 isolated-stack.mjs가 맡는다.
import {
  expectedMigrations,
  findFreePort,
  runIsolatedVerify,
  summarizeVitest,
} from './isolated-stack.mjs'

const pgPort = await findFreePort()
const redisPort = await findFreePort()
const password = 'aitube_verify'
const databaseUrl = `postgres://aitube:${password}@127.0.0.1:${pgPort}/aitube`
const redisUrl = `redis://127.0.0.1:${redisPort}`

await runIsolatedVerify({
  kind: 'queue',
  env: {
    AITUBE_PG_PORT: pgPort,
    AITUBE_PG_PASSWORD: password,
    AITUBE_REDIS_PORT: redisPort,
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    // 큐 테스트는 이 전용 변수가 있어야만 접속한다(사용자 개발 DB·Redis 기본값으로 붙지 않도록)
    AITUBE_TEST_DATABASE_URL: databaseUrl,
    AITUBE_TEST_REDIS_URL: redisUrl,
  },
  steps: ({ compose, npm, migrate, countAppliedMigrations }) => [
    [
      '(1) postgres·redis 기동(healthy)',
      async () => {
        await compose('up', '-d', '--wait', 'postgres', 'redis')
        return [true, `pg 127.0.0.1:${pgPort}, redis 127.0.0.1:${redisPort}`]
      },
    ],
    [
      '(2) api 빌드(dist/main.js·cli.js)',
      async () => {
        await npm('-w', '@aitube/api', 'build')
        return [true, 'nest build']
      },
    ],
    [
      '(3) 마이그레이션 적용(dist/cli.js db:migrate)',
      async () => {
        await migrate()
        const count = await countAppliedMigrations()
        return [count === expectedMigrations, `적용 ${count}/${expectedMigrations}`]
      },
    ],
    [
      '(4) 큐 테스트(실제 PG·Redis, test:queue)',
      async () => [true, summarizeVitest(await npm('-w', '@aitube/api', 'test:queue'))],
    ],
    [
      '(5) 워커 큐 테스트(실제 Redis·가짜 api, test:queue)',
      async () => [true, summarizeVitest(await npm('-w', '@aitube/worker', 'test:queue'))],
    ],
  ],
})
