// 큐 relay 검증(Ticket 13, npm run verify:13): 실행마다 고유한 격리 Compose 프로젝트로 postgres·redis만 띄운다(임의 빈 포트).
// 순서: 기동 → api 빌드 → 마이그레이션 → 실제 PG·Redis relay 테스트(test:queue) → 빌드된 ROLE=jobs 프로세스 relay·정상 종료
//       → 마이그레이션 재실행 no-op → 정리. 격리·정리·신호 처리는 isolated-stack.mjs가 맡는다.
import { expectedMigrations, freePort, runIsolatedVerify } from './isolated-stack.mjs'

const pgPort = await freePort()
const redisPort = await freePort()
const password = 'aitube_verify'
const databaseUrl = `postgres://aitube:${password}@127.0.0.1:${pgPort}/aitube`
const redisUrl = `redis://127.0.0.1:${redisPort}`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 빌드된 ROLE=jobs 프로세스로 합성 잡 1건이 relay되고 SIGTERM에 정상 종료(코드 0)하는지 확인한다 */
async function jobsProcessRelay({ compose, psql, spawnTracked }) {
  const jobKey = 'transcribe-Verify_q13-large-v3'
  const jobId = `${jobKey}-g1`
  // 공용 추적에 등록된 자식: 검증이 신호로 중단되면 isolated-stack이 같은 신호를 전달하고 종료를 기다린다
  const child = spawnTracked(process.execPath, ['apps/api/dist/main.js'], {
    ROLE: 'jobs',
    RELAY_INTERVAL_MS: '200',
    PORT: '',
    HOST: '',
  })
  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })
  const exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal })),
  )
  try {
    await psql(
      `INSERT INTO pipeline.jobs (job_key, kind, video_id, params) VALUES ('${jobKey}', 'transcribe', 'Verify_q13-', '{"videoId":"Verify_q13-","whisperModel":"large-v3"}');` +
        ` INSERT INTO pipeline.dispatch_outbox (job_key, generation) VALUES ('${jobKey}', 1);`,
    )
    let published = false
    for (let i = 0; i < 75 && !published; i += 1) {
      await sleep(200)
      published =
        (await compose('exec', '-T', 'redis', 'redis-cli', 'EXISTS', `bull:fresh:${jobId}`)) === '1'
    }
    const relayed = await psql(
      `SELECT count(*) FROM pipeline.dispatch_outbox WHERE job_key = '${jobKey}' AND relayed_at IS NOT NULL`,
    )
    child.kill('SIGTERM')
    const result = await Promise.race([exited, sleep(10_000).then(() => ({ code: 'timeout' }))])
    const leaked = output.includes('redis://') || output.includes(`:${redisPort}`)
    // Nest 종료 훅은 정리(app.close)를 마친 뒤 같은 신호로 자신을 다시 종료한다(code null, signal SIGTERM)
    const exitedBySignal = result.code === 0 || result.signal === 'SIGTERM'
    const graceful = output.includes('relay 중지') && output.includes('큐 연결 종료')
    const ok = published && relayed === '1' && exitedBySignal && graceful && !leaked
    return [
      ok,
      `BullMQ ${jobId} ${published ? '있음' : '없음'}, relayed ${relayed}, 종료 ${result.signal ?? `코드 ${result.code}`}` +
        `, 정리 로그 ${graceful ? '있음' : '없음'}, 로그 접속 정보 ${leaked ? '있음' : '없음'}`,
    ]
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await exited
    // 다음 단계(재실행 no-op 등)에 영향이 없도록 합성 행을 지운다
    await psql(
      `DELETE FROM pipeline.dispatch_outbox WHERE job_key = '${jobKey}'; DELETE FROM pipeline.jobs WHERE job_key = '${jobKey}';`,
    )
  }
}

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
  steps: (ctx) => [
    [
      '(1) postgres·redis 기동(healthy)',
      async () => {
        await ctx.compose('up', '-d', '--wait', 'postgres', 'redis')
        return [true, `pg 127.0.0.1:${pgPort}, redis 127.0.0.1:${redisPort}`]
      },
    ],
    [
      '(2) api 빌드(dist/main.js·cli.js)',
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
      '(4) relay 테스트(실제 PG·Redis, test:queue)',
      async () => {
        const output = await ctx.npm('-w', '@aitube/api', 'test:queue')
        const summary = output.match(/Tests\s+.*$/m)?.[0] ?? '요약 없음'
        return [true, summary.replace(/\s+/g, ' ')]
      },
    ],
    ['(5) dist ROLE=jobs 프로세스 relay·SIGTERM 정상 종료', () => jobsProcessRelay(ctx)],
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
