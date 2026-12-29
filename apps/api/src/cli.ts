// api 운영 명령 CLI 진입점(main.ts의 HTTP 서버와 나란히): db:migrate·discovery:*·worker:register·worker:revoke·settings:summary-model·jobs:failed·jobs:retry·jobs:rerun·search:reindex·search:reindex-video·search:backfill-terms. 명령마다 필요한 모듈만 Nest 애플리케이션 컨텍스트로 띄운다.
// 실행: 루트에서 `npm run db:migrate` 등(api 빌드 후 node apps/api/dist/cli.js <명령>)
import 'reflect-metadata'
import { type INestApplicationContext, Module, type ModuleMetadata } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { DatabaseModule, DB } from './common/database/database.module.js'
import { migrateDatabase } from './common/database/database-migration.js'
import { pgErrorCode } from './common/database/db-write.js'
import { MongoModule } from './common/mongo/mongo.module.js'
import { DiscoveryModule } from './modules/discovery/discovery.module.js'
import { type DecisionCounts, DiscoveryService } from './modules/discovery/discovery.service.js'
import {
  PipelineFailureModule,
  PipelineSettingsModule,
  PipelineWorkerModule,
} from './modules/pipeline/pipeline.module.js'
import {
  PipelineFailureService,
  PipelineSettingsService,
  PipelineWorkerService,
} from './modules/pipeline/pipeline.service.js'
import { SearchIndexModule, SearchTermsBackfillModule } from './modules/search/search.module.js'
import { SearchIndexService, SearchTermsBackfillService } from './modules/search/search.service.js'

/** 출력 대상(테스트에서 바꾼다) */
export interface CliOutput {
  log(line: string): void
  error(line: string): void
}

type ContextImports = NonNullable<ModuleMetadata['imports']>

/** jobs:failed 목록의 잡 한 건(서비스 공개 반환형) */
type FailedJob = Awaited<ReturnType<PipelineFailureService['listFailedJobs']>>[number]

/** 모듈 목록으로 애플리케이션 컨텍스트를 만든다(테스트에서 바꾼다) */
export type CreateContext = (imports: ContextImports) => Promise<INestApplicationContext>

interface Command {
  imports: ContextImports
  /** 명령 뒤에 받는 위치 인자 이름(개수가 정확히 맞아야 실행한다) */
  params?: readonly string[]
  run(app: INestApplicationContext, out: CliOutput, args: readonly string[]): Promise<number>
}

const DISCOVERY_IMPORTS = [DatabaseModule, MongoModule, DiscoveryModule]
// 워커 등록·폐기: DB만(HTTP·Mongo·YouTube·Redis·lease 설정 불필요)
const WORKER_IMPORTS = [DatabaseModule, PipelineWorkerModule]
// pipeline 설정 변경: DB만
const SETTINGS_IMPORTS = [DatabaseModule, PipelineSettingsModule]
// FAILED 잡 조회·재시도·재전사: DB만(재발행은 outbox 행을 relay가 처리한다)
const JOBS_IMPORTS = [DatabaseModule, PipelineFailureModule]
// 검색 강제 재색인: DB와 embedder(EMBEDDER_URL)만
const SEARCH_IMPORTS = [DatabaseModule, SearchIndexModule]
// 글자 검색 낱말 백필: DB만(embedder를 부르지 않는다)
const SEARCH_TERMS_IMPORTS = [DatabaseModule, SearchTermsBackfillModule]

/** 명령 이름 → 필요한 모듈 + 실행 함수. 반환값은 종료 코드. */
export const COMMANDS: Record<string, Command> = {
  'db:migrate': {
    // Mongo·YouTube 키 불필요
    imports: [DatabaseModule],
    async run(app, out) {
      await migrateDatabase(app.get(DB))
      out.log('마이그레이션 적용 완료')
      return 0
    },
  },
  'discovery:fetch': {
    imports: DISCOVERY_IMPORTS,
    async run(app, out) {
      const result = await app.get(DiscoveryService).fetchChannels()
      const skipped = result.evaluatedCount - result.written
      out.log(
        `검색 결과 ${result.searchCount}건 · 고유 채널 ${result.uniqueChannelCount}개 · 상세 ${result.evaluatedCount}개`,
      )
      out.log(
        `판정 ${formatDecisionCounts(result.counts)} · DB 저장 ${result.written}개` +
          (skipped > 0 ? ` (더 최근 수집본이 있어 건너뜀 ${skipped}개)` : ''),
      )
      out.log(`사용 쿼터 추정: ${result.estimatedQuotaUnits} units`)
      return 0
    },
  },
  'discovery:uploads': {
    imports: DISCOVERY_IMPORTS,
    async run(app, out) {
      const result = await app.get(DiscoveryService).fetchUploads()
      if (result.quotaStop) {
        out.error(
          `${result.quotaStop.message} (${result.quotaStop.at}/${result.targetCount}번째 채널에서 중단)`,
        )
      }
      for (const { channelId, reason } of result.failures) out.error(`실패 ${channelId}: ${reason}`)
      out.log(
        `대상 채널 ${result.targetCount}개 · 성공 ${result.succeeded} · 실패 ${result.failures.length} · 영상 저장 ${result.videoCount}건`,
      )
      out.log(`사용 쿼터 추정: ${result.calls} units`)
      return 0
    },
  },
  'discovery:reevaluate': {
    imports: DISCOVERY_IMPORTS,
    async run(app, out) {
      const result = await app.get(DiscoveryService).reevaluate()
      out.log(
        `재평가 ${result.evaluatedCount}개 (규칙 ${result.ruleVersion}) · 갱신 ${result.updatedCount} · 건너뜀 ${result.skipped}(읽은 뒤 다시 수집됨) · 판정 변경 ${result.changedCount}개`,
      )
      out.log(`이전: ${formatDecisionCounts(result.before)}`)
      out.log(`이후: ${formatDecisionCounts(result.after)}`)
      return 0
    },
  },
  'worker:register': {
    imports: WORKER_IMPORTS,
    params: ['<워커ID>'],
    async run(app, out, [workerId]) {
      const token = await app.get(PipelineWorkerService).registerWorker(workerId)
      // 토큰 원문은 여기서 한 번만 출력한다(DB에는 SHA-256 해시만 있다)
      out.log(
        `워커 ${workerId} 등록 완료. 토큰은 다시 표시되지 않으니 워커 설정에 바로 저장하세요.`,
      )
      out.log(`토큰: ${token}`)
      return 0
    },
  },
  'worker:revoke': {
    imports: WORKER_IMPORTS,
    params: ['<워커ID>'],
    async run(app, out, [workerId]) {
      await app.get(PipelineWorkerService).revokeWorker(workerId)
      out.log(`워커 ${workerId} 폐기 완료. 이 워커의 내부 API 요청은 이제 401입니다.`)
      return 0
    },
  },
  'settings:summary-model': {
    imports: SETTINGS_IMPORTS,
    params: ['<모델>'],
    async run(app, out, [summaryModel]) {
      const { previous, current } = await app
        .get(PipelineSettingsService)
        .updateSummaryModel(summaryModel)
      out.log(`요약 모델: ${previous} → ${current}`)
      out.log('이후 만들어지는 summarize 잡부터 적용됩니다(이미 만든 잡은 그대로).')
      return 0
    },
  },
  'jobs:failed': {
    imports: JOBS_IMPORTS,
    async run(app, out) {
      const failed = await app.get(PipelineFailureService).listFailedJobs()
      if (failed.length === 0) {
        out.log('FAILED 잡이 없습니다.')
        return 0
      }
      for (const job of failed) out.log(formatFailedJob(job))
      out.log(`FAILED 잡 ${failed.length}개. 다시 돌리려면 jobs:retry <jobKey>`)
      return 0
    },
  },
  'jobs:retry': {
    imports: JOBS_IMPORTS,
    params: ['<jobKey>'],
    async run(app, out, [jobKey]) {
      const generation = await app.get(PipelineFailureService).retryFailedJob(jobKey)
      out.log(
        `잡 ${jobKey}: 세대 ${generation}(attempt 0)으로 다시 대기시켰습니다. relay(ROLE=jobs)가 큐에 발행합니다.`,
      )
      return 0
    },
  },
  'jobs:rerun': {
    imports: JOBS_IMPORTS,
    params: ['<jobKey>'],
    async run(app, out, [jobKey]) {
      const generation = await app.get(PipelineFailureService).rerunTranscribeJob(jobKey)
      out.log(
        `전사 ${jobKey}: 세대 ${generation}(attempt 0)으로 재전사를 대기시켰습니다. 이전 세대 결과는 남고, 완료되면 요약도 새 세대로 다시 만듭니다.`,
      )
      return 0
    },
  },
  'search:reindex': {
    imports: SEARCH_IMPORTS,
    async run(app, out) {
      const { indexed, total } = await app.get(SearchIndexService).reindexAllVideos()
      out.log(`검색 재색인 ${indexed}/${total}편 완료`)
      return 0
    },
  },
  'search:reindex-video': {
    imports: SEARCH_IMPORTS,
    params: ['<videoId>'],
    async run(app, out, [videoId]) {
      if (!(await app.get(SearchIndexService).reindexVideo(videoId))) {
        out.error(`영상 ${videoId}: 요약 리비전이 없어 색인할 원천이 없습니다.`)
        return 1
      }
      out.log(`영상 ${videoId} 검색 재색인 완료`)
      return 0
    },
  },
  'search:backfill-terms': {
    imports: SEARCH_TERMS_IMPORTS,
    async run(app, out) {
      const written = await app.get(SearchTermsBackfillService).backfillChunkTerms()
      out.log(`글자 검색 낱말 ${written}개 청크 완료`)
      return 0
    },
  },
}

export const USAGE = `사용법: node apps/api/dist/cli.js <명령> [인자]\n명령: ${Object.entries(
  COMMANDS,
)
  .map(([name, command]) => [name, ...(command.params ?? [])].join(' '))
  .join(', ')}`

/** 종료(연결 정리) 실패 메시지. 드라이버 오류에는 접속 정보가 섞일 수 있어 원래 메시지는 싣지 않는다. */
export const CLOSE_FAILED_MESSAGE = '애플리케이션 종료(DB·Mongo 연결 정리)에 실패했습니다.'

@Module({})
class CliModule {}

/**
 * 명령을 실행하고 종료 코드를 돌려준다. 이 함수는 throw하지 않는다.
 * 컨텍스트는 성공·실패와 무관하게 닫는다(연결 종료는 각 모듈의 onApplicationShutdown).
 * 오류는 정제된 한 줄만 출력한다: 명령이 실패하면 그 메시지, 명령은 성공했는데 종료가 실패하면 CLOSE_FAILED_MESSAGE.
 */
export async function runCli(
  args: readonly string[],
  out: CliOutput = console,
  create: CreateContext = createDefaultContext,
): Promise<number> {
  const [name, ...params] = args
  const command = name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null
  if (!command || params.length !== (command.params?.length ?? 0)) {
    out.error(USAGE)
    return 1
  }
  let app: INestApplicationContext | undefined
  let code: number
  try {
    app = await create(command.imports)
    code = await command.run(app, out, params)
  } catch (error) {
    out.error(formatErrorMessage(error))
    code = 1
  }
  try {
    await app?.close()
  } catch {
    // 명령이 이미 실패했다면 그 메시지 한 줄만 남긴다
    if (code === 0) out.error(CLOSE_FAILED_MESSAGE)
    code = 1
  }
  return code
}

/** 기본 컨텍스트: Nest 로그를 끄고(출력 유지), 부팅 오류는 process.exit 대신 throw(abortOnError: false) */
function createDefaultContext(imports: ContextImports): Promise<INestApplicationContext> {
  return NestFactory.createApplicationContext(
    { module: CliModule, imports },
    { logger: false, abortOnError: false },
  )
}

/**
 * 출력해도 안전한 오류 메시지. Drizzle 쿼리 오류는 메시지에 SQL이 들어 있어 오류 코드만 남긴다.
 * 그 밖의 오류는 각 계층이 이미 정제한 메시지(DbWriteError·Mongo URI 정제·키 치환)를 그대로 쓴다. cause·stack은 출력하지 않는다.
 */
function formatErrorMessage(error: unknown): string {
  if (typeof (error as { query?: unknown } | null)?.query === 'string') {
    return `Postgres 쿼리 실패(코드 ${pgErrorCode(error)})`
  }
  return String((error as Error | null)?.message ?? error)
}

/** 목록 한 줄: jobKey·종류·세대·시도 수·실패 kind(단계)·실패 시각 */
function formatFailedJob(job: FailedJob): string {
  const stage = job.failureStage === null ? '' : `@${job.failureStage}`
  return `${job.jobKey} ${job.kind} g${job.generation} attempt=${job.attempt} ${job.failureKind}${stage} ${job.failedAt.toISOString()}`
}

function formatDecisionCounts(counts: DecisionCounts): string {
  return `pass ${counts.pass} · review ${counts.review} · reject ${counts.reject}`
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2))
}
