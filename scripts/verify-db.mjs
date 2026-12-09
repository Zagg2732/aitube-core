// DB 검증(Ticket 07a·07m): 개발 스택(aitube)과 분리된, 실행마다 고유한 Compose 프로젝트로 postgres·mongo만 띄운다.
// 순서: 기동(healthy 대기) → api 빌드 → 마이그레이션(dist CLI) → DB 테스트 → 마이그레이션 재실행이 no-op인지 확인 → 정리.
// 격리·정리·신호 처리는 isolated-stack.mjs가 맡는다.
import { expectedMigrations, freePort, runIsolatedVerify } from './isolated-stack.mjs'

// 사용자 셸의 비밀번호·접속 URL 변수와 무관하게 이 실행 전용 값으로 고정
const pgPort = await freePort()
const mongoPort = await freePort()
const password = 'aitube_verify'
const databaseUrl = `postgres://aitube:${password}@127.0.0.1:${pgPort}/aitube`
const mongoUri = `mongodb://aitube:${password}@127.0.0.1:${mongoPort}/aitube?authSource=admin`

await runIsolatedVerify({
  kind: 'db',
  env: {
    AITUBE_PG_PORT: pgPort,
    AITUBE_PG_PASSWORD: password,
    AITUBE_MONGO_PORT: mongoPort,
    AITUBE_MONGO_PASSWORD: password,
    DATABASE_URL: databaseUrl,
    MONGODB_URI: mongoUri,
    // DB 테스트는 이 전용 변수가 있어야만 쿼리한다(사용자 개발 DB 기본값으로 붙지 않도록)
    AITUBE_TEST_DATABASE_URL: databaseUrl,
    AITUBE_TEST_MONGODB_URI: mongoUri,
  },
  steps: ({ compose, npm, migrate, appliedCount }) => [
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
        return [count === expectedMigrations, `적용 ${count}/${expectedMigrations}`]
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
        return [count === expectedMigrations, `적용 ${count}/${expectedMigrations}`]
      },
    ],
  ],
})
