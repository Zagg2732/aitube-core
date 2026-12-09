// 워커 complete·완료 영수증·후속 요약 잡 검증(Ticket 15, npm run verify:15): 실행마다 고유한 격리 Compose 프로젝트로 postgres만 띄운다(임의 빈 포트).
// 순서: 기동 → api 빌드 → 마이그레이션(0006 시드 확인) → 실제 PG complete 테스트(test:db 중 pipeline-complete)
//       → 빌드된 CLI settings:summary-model → 마이그레이션 재실행 no-op(시드 재삽입 없음) → 정리. 격리·정리·신호 처리는 isolated-stack.mjs가 맡는다.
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

const settingsRow = (psql) =>
  psql("SELECT COUNT(*) || ',' || MAX(summary_model) FROM pipeline.pipeline_settings")

/** 빌드된 CLI로 요약 모델을 바꾸고, 잘못된 이름·인자 없음은 DB를 바꾸지 않는지 확인한다 */
async function settingsCli({ cli, psql }) {
  const changed = await runCli(cli, 'settings:summary-model', 'qwen3:14b')
  const afterChange = await settingsRow(psql)
  const invalid = await runCli(cli, 'settings:summary-model', 'bad model;rm')
  const afterInvalid = await settingsRow(psql)
  const missingArg = await runCli(cli, 'settings:summary-model')
  const ok =
    changed.code === 0 &&
    changed.output.includes('요약 모델: gemma4:12b → qwen3:14b') &&
    afterChange === '1,qwen3:14b' &&
    invalid.code === 1 &&
    afterInvalid === '1,qwen3:14b' &&
    missingArg.code === 1 &&
    missingArg.output.includes('settings:summary-model <모델>')
  return [
    ok,
    `변경 exit ${changed.code}(행 ${afterChange}), 잘못된 이름 exit ${invalid.code}(행 ${afterInvalid}), 인자 없음 exit ${missingArg.code}`,
  ]
}

await runIsolatedVerify({
  kind: 'complete',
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
      '(3) 마이그레이션 적용과 0006 시드(dist/cli.js db:migrate)',
      async () => {
        await ctx.migrate()
        const count = await ctx.appliedCount()
        const seed = await settingsRow(ctx.psql)
        return [
          count === expectedMigrations && seed === '1,gemma4:12b',
          `적용 ${count}/${expectedMigrations}, 설정 행 ${seed}`,
        ]
      },
    ],
    [
      '(4) complete 테스트(실제 PG, test/db/pipeline-complete.db.test.ts)',
      async () => {
        const output = await ctx.npm(
          '-w',
          '@aitube/api',
          'test:db',
          '--',
          'test/db/pipeline-complete.db.test.ts',
        )
        const summary = output.match(/Tests\s+.*$/m)?.[0] ?? '요약 없음'
        return [true, summary.replace(/\s+/g, ' ')]
      },
    ],
    [
      '(5) dist CLI settings:summary-model(변경·이전 값 출력, 잘못된 이름 거절)',
      () => settingsCli(ctx),
    ],
    [
      '(6) 마이그레이션 재실행 no-op(시드가 바꾼 설정을 되돌리지 않음)',
      async () => {
        await ctx.migrate()
        const count = await ctx.appliedCount()
        const row = await settingsRow(ctx.psql)
        return [
          count === expectedMigrations && row === '1,qwen3:14b',
          `적용 ${count}/${expectedMigrations}, 설정 행 ${row}`,
        ]
      },
    ],
  ],
})
