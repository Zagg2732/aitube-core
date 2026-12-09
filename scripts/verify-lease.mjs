// 워커 claim·heartbeat lease 검증(Ticket 14, npm run verify:14): 실행마다 고유한 격리 Compose 프로젝트로 postgres만 띄운다(임의 빈 포트).
// 순서: 기동 → api 빌드 → 마이그레이션 → 실제 PG lease 테스트(test:db 중 pipeline-lease) → 빌드된 CLI worker:register·revoke
//       → 마이그레이션 재실행 no-op → 정리. 격리·정리·신호 처리는 isolated-stack.mjs가 맡는다.
import { createHash } from 'node:crypto'
import { expectedMigrations, freePort, runIsolatedVerify } from './isolated-stack.mjs'

const pgPort = await freePort()
const password = 'aitube_verify'
const databaseUrl = `postgres://aitube:${password}@127.0.0.1:${pgPort}/aitube`

/** CLI를 실행해 종료 코드와 출력을 돌려준다(실패도 throw하지 않음) */
async function runCli(cli, ...args) {
  try {
    return { code: 0, output: await cli(...args) }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { code: error.code, output: `${error.stdout ?? ''}${error.stderr ?? ''}`.trim() }
  }
}

/** 빌드된 CLI로 합성 워커를 등록·폐기하고, DB에 토큰 해시만 남는지 확인한다 */
async function workerCli({ cli, psql }) {
  const workerId = 'verify-w14'
  try {
    const registered = await runCli(cli, 'worker:register', workerId)
    const token = registered.output.match(/^토큰: ([A-Za-z0-9_-]{43})$/m)?.[1]
    const tokenLines = registered.output.split('\n').filter((line) => token && line.includes(token))
    const stored = await psql(
      `SELECT token_hash FROM pipeline.workers WHERE worker_id = '${workerId}' AND enabled`,
    )
    const hashOnly =
      token !== undefined &&
      stored === createHash('sha256').update(token).digest('hex') &&
      (await psql(
        `SELECT count(*) FROM pipeline.workers w WHERE POSITION('${token}' IN row_to_json(w)::text) > 0`,
      )) === '0'
    const duplicate = await runCli(cli, 'worker:register', workerId)
    const revoked = await runCli(cli, 'worker:revoke', workerId)
    const state = await psql(
      `SELECT enabled::text || ',' || (revoked_at IS NOT NULL)::text FROM pipeline.workers WHERE worker_id = '${workerId}'`,
    )
    const again = await runCli(cli, 'worker:revoke', workerId)
    const missingArg = await runCli(cli, 'worker:register')
    const ok =
      registered.code === 0 &&
      tokenLines.length === 1 &&
      hashOnly &&
      duplicate.code === 1 &&
      duplicate.output.includes('이미 등록된 워커 ID') &&
      revoked.code === 0 &&
      state === 'false,true' &&
      again.code === 1 &&
      missingArg.code === 1 &&
      missingArg.output.includes('worker:register <워커ID>')
    return [
      ok,
      `등록 exit ${registered.code}·토큰 출력 ${tokenLines.length}줄·DB 해시만 ${hashOnly ? '예' : '아니오'}` +
        `, 중복 등록 exit ${duplicate.code}, 폐기 exit ${revoked.code}(enabled,revoked=${state})` +
        `, 재폐기 exit ${again.code}, 인자 없음 exit ${missingArg.code}`,
    ]
  } finally {
    await psql(`DELETE FROM pipeline.workers WHERE worker_id = '${workerId}'`)
  }
}

await runIsolatedVerify({
  kind: 'lease',
  env: {
    AITUBE_PG_PORT: pgPort,
    AITUBE_PG_PASSWORD: password,
    DATABASE_URL: databaseUrl,
    // DB 테스트는 이 전용 변수가 있어야만 쿼리한다(사용자 개발 DB 기본값으로 붙지 않도록)
    AITUBE_TEST_DATABASE_URL: databaseUrl,
  },
  steps: (ctx) => [
    [
      '(1) postgres 기동(healthy)',
      async () => {
        await ctx.compose('up', '-d', '--wait', 'postgres')
        return [true, `pg 127.0.0.1:${pgPort}`]
      },
    ],
    [
      '(2) api 빌드(dist/cli.js)',
      async () => {
        await ctx.npm('-w', '@aitube/api', 'build')
        return [true, 'nest build']
      },
    ],
    [
      '(3) 마이그레이션 적용(dist/cli.js db:migrate)',
      async () => {
        await ctx.migrate()
        const count = await ctx.appliedCount()
        return [count === expectedMigrations, `적용 ${count}/${expectedMigrations}`]
      },
    ],
    [
      '(4) lease 테스트(실제 PG, test/db/pipeline-lease.db.test.ts)',
      async () => {
        const output = await ctx.npm(
          '-w',
          '@aitube/api',
          'test:db',
          '--',
          'test/db/pipeline-lease.db.test.ts',
        )
        const summary = output.match(/Tests\s+.*$/m)?.[0] ?? '요약 없음'
        return [true, summary.replace(/\s+/g, ' ')]
      },
    ],
    ['(5) dist CLI worker:register·worker:revoke(토큰 1회 출력, DB 해시만)', () => workerCli(ctx)],
    [
      '(6) 마이그레이션 재실행 no-op(dist/cli.js db:migrate)',
      async () => {
        await ctx.migrate()
        const count = await ctx.appliedCount()
        return [count === expectedMigrations, `적용 ${count}/${expectedMigrations}`]
      },
    ],
  ],
})
