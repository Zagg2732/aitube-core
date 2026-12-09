// 서버 진입점. 같은 빌드를 ROLE로 나눠 띄운다: api = HTTP 서버(relay 없음), jobs = outbox relay(HTTP 없음)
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

export interface BootstrapOptions {
  /** Nest 로거(테스트에서 끈다) */
  logger?: LoggerService | LogLevel[] | false
}

/** 본문 한도를 넓히는 경로: 워커 complete(POST /internal/jobs/:jobKey/complete). 쿼리는 허용, 하위 경로·끝 슬래시는 제외 */
const COMPLETE_PATH = /^\/internal\/jobs\/[^/?#]+\/complete(?:\?|$)/

const header = (request: IncomingMessage, name: string) => {
  const value = request.headers[name]
  return typeof value === 'string' ? value : ''
}

/**
 * 16MB 파서가 읽을 요청: complete 경로의 POST·JSON이고 Bearer 헤더 형식을 갖춘 요청
 */
function isCompleteJsonRequest(request: IncomingMessage): boolean {
  return (
    request.method === 'POST' &&
    COMPLETE_PATH.test(request.url ?? '') &&
    header(request, 'content-type').split(';')[0]?.trim().toLowerCase() === 'application/json' &&
    /^Bearer \S+$/.test(header(request, 'authorization'))
  )
}

/**
 * JSON 본문 파서를 경로별 한도로 등록한다
 */
export function configureBodyParsers(app: NestExpressApplication): void {
  // 16MB 파서가 읽을 요청만 16MB 한도로 읽는다. 나머지는 기본 파서가 읽는다.
  app.useBodyParser('json', { limit: COMPLETE_BODY_LIMIT_BYTES, type: isCompleteJsonRequest })
  app.useBodyParser('json') // Nest는 이미 jsonParser가 등록돼 있으면 기본 JSON 파서를 다시 넣지 않음
}

/** ROLE에 맞는 앱을 띄운다. api는 listen까지 한 HTTP 앱, jobs는 relay가 도는 애플리케이션 컨텍스트를 돌려준다 */
export async function bootstrap(options: BootstrapOptions = {}): Promise<INestApplicationContext> {
  const role = readRole()
  // abortOnError: false -> 설정 누락 등 부팅 오류는 process.exit 대신 throw 되어 테스에서 잡을 수 있다
  const nestOptions = { ...options, abortOnError: false }
  if (role === 'jobs') {
    // HTTP 서버(포트 리스닝)를 열지 않는 독립형 애플리케이션 컨텍스트만 띄운다.
    const app = await NestFactory.createApplicationContext(JobsAppModule, nestOptions)
    app.enableShutdownHooks()
    return app
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, nestOptions)
  configureBodyParsers(app)
  app.enableShutdownHooks()
  const { host, port } = app.get<HttpConfig>(HTTP_CONFIG)
  await app.listen(port, host)
  return app
}

// main.ts를 직접 node로 띄우면 bootstrap()을 실행한다. 테스트에서 import하면 실행하지 않는다.
if (import.meta.main) {
  await bootstrap()
}
