// 서버 진입점. 같은 빌드를 ROLE로 나눠 띄운다: api = HTTP 서버(relay 없음), jobs = outbox relay·reconciler(HTTP 없음)
// ROLE은 common/config/api-config.ts의 readRole()이 process.env.ROLE을 읽어 결정한다.
import 'reflect-metadata'
import type { IncomingMessage } from 'node:http'
import { COMPLETE_BODY_LIMIT_BYTES } from '@aitube/job-contracts'
import type { INestApplicationContext, LoggerService, LogLevel } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule, JobsAppModule } from './app.module.js'
import { type HttpConfig, readRole } from './common/config/api-config.js'
import { HTTP_CONFIG } from './common/config/api-config.module.js'
import { createRequestLogMiddleware } from './common/http/request-log.middleware.js'

export interface BootstrapOptions {
  /** Nest 로거(테스트에서 끈다) */
  logger?: LoggerService | LogLevel[] | false
}

/** 본문 한도를 넓히는 경로: 워커 complete(POST /internal/jobs/:jobKey/complete). 쿼리는 허용, 하위 경로·끝 슬래시는 제외 */
const COMPLETE_PATH_PATTERN = /^\/internal\/jobs\/[^/?#]+\/complete(?:\?|$)/
const BEARER_HEADER_PATTERN = /^Bearer \S+$/
const JSON_MEDIA_TYPE = 'application/json'

/**
 * ROLE=api HTTP 앱의 공통 미들웨어와 본문 파서를 등록한다.
 * 요청 로그는 본문 파서(413·400)·가드(401)·라우트 없음(404) 응답까지 남기도록 본문 파서보다 먼저 등록한다.
 */
export function configureHttpApp(app: NestExpressApplication): void {
  app.use(createRequestLogMiddleware())
  configureBodyParsers(app)
}

/**
 * JSON 본문 파서를 경로별 한도로 등록한다
 */
export function configureBodyParsers(app: NestExpressApplication): void {
  // 16MB 파서가 읽을 요청만 16MB 한도로 읽는다. 나머지는 기본 파서가 읽는다.
  app.useBodyParser('json', { limit: COMPLETE_BODY_LIMIT_BYTES, type: isCompleteJsonRequest })
  app.useBodyParser('json') // Nest는 이미 jsonParser가 등록돼 있으면 기본 JSON 파서를 다시 넣지 않음
}

/** ROLE에 맞는 앱을 띄운다. api는 listen까지 한 HTTP 앱, jobs는 relay·reconciler가 도는 애플리케이션 컨텍스트를 돌려준다 */
export async function bootstrap(options: BootstrapOptions = {}): Promise<INestApplicationContext> {
  const role = readRole()
  // abortOnError: false -> 설정 누락 등 부팅 오류는 process.exit 대신 throw 되어 테스트에서 잡을 수 있다
  const nestOptions = { ...options, abortOnError: false }
  if (role === 'jobs') {
    const app = await NestFactory.createApplicationContext(JobsAppModule, nestOptions)
    app.enableShutdownHooks()
    return app
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, nestOptions)
  configureHttpApp(app)
  app.enableShutdownHooks()
  const { host, port } = app.get<HttpConfig>(HTTP_CONFIG)
  await app.listen(port, host)
  return app
}

/**
 * 16MB 파서가 읽을 요청: complete 경로의 POST·JSON이고 Bearer 헤더 형식을 갖춘 요청
 */
function isCompleteJsonRequest(request: IncomingMessage): boolean {
  return (
    request.method === 'POST' &&
    COMPLETE_PATH_PATTERN.test(request.url ?? '') &&
    readHeader(request, 'content-type').split(';')[0]?.trim().toLowerCase() === JSON_MEDIA_TYPE &&
    BEARER_HEADER_PATTERN.test(readHeader(request, 'authorization'))
  )
}

function readHeader(request: IncomingMessage, name: string): string {
  const value = request.headers[name]
  return typeof value === 'string' ? value : ''
}

// main.ts를 직접 node로 띄우면 bootstrap()을 실행한다. 테스트에서 import하면 실행하지 않는다.
if (import.meta.main) {
  await bootstrap()
}
