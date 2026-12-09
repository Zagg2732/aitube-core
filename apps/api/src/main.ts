// 서버 진입점. 같은 빌드를 ROLE로 나눠 띄운다: api = HTTP 서버(relay 없음), jobs = outbox relay(HTTP 없음)
// ROLE은 common/config/api-config.ts의 readRole()이 process.env.ROLE을 읽어 결정한다.
import 'reflect-metadata'
import type { INestApplicationContext, LoggerService, LogLevel } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { AppModule, JobsAppModule } from './app.module.js'
import { type HttpConfig, readRole } from './common/config/api-config.js'
import { HTTP_CONFIG } from './common/config/api-config.module.js'

export interface BootstrapOptions {
  /** Nest 로거(테스트에서 끈다) */
  logger?: LoggerService | LogLevel[] | false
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
  const app = await NestFactory.create(AppModule, nestOptions)
  app.enableShutdownHooks()
  const { host, port } = app.get<HttpConfig>(HTTP_CONFIG)
  await app.listen(port, host)
  return app
}

// main.ts를 직접 node로 띄우면 bootstrap()을 실행한다. 테스트에서 import하면 실행하지 않는다.
if (import.meta.main) {
  await bootstrap()
}
