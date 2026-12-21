// 워커 진입점: HTTP 서버 없이 애플리케이션 컨텍스트만 띄우고 SIGTERM·SIGINT에 정리한 뒤 코드 0으로 끝난다.
// 설정(env 파일 권한·값 형식)은 WORKER_CONFIG provider가 모듈을 만들 때 검증한다(틀리면 기동 실패).
import 'reflect-metadata'
import type { INestApplicationContext, LoggerService, LogLevel } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { Logger as PinoNestLogger } from 'nestjs-pino'
import { WorkerAppModule } from './app.module.js'
import { JobConsumerService } from './modules/job/job.service.js'
import { SupervisorService } from './modules/supervisor/supervisor.service.js'

export interface BootstrapOptions {
  /** Nest 로거(테스트에서 끈다) */
  logger?: LoggerService | LogLevel[] | false
}

/** 종료 신호: launchd·터미널(Ctrl+C) */
export const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT'] as const
/** 워커 토큰 거절(401)로 멈출 때의 종료 코드 */
export const UNAUTHORIZED_EXIT_CODE = 1

export async function bootstrap(options: BootstrapOptions = {}): Promise<INestApplicationContext> {
  const shouldUsePinoLogger = options.logger === undefined
  // abortOnError: false -> 설정 오류는 process.exit 대신 throw 되어 테스트에서 잡을 수 있다
  // bufferLogs: 모듈을 만드는 동안의 부팅 로그를 모았다가 pino 로거를 설치할 때 JSON으로 내보낸다
  const app = await NestFactory.createApplicationContext(WorkerAppModule, {
    ...options,
    bufferLogs: shouldUsePinoLogger,
    abortOnError: false,
  })
  // 시험이 로거를 넘기면 그 로거를 둔다
  if (shouldUsePinoLogger) app.useLogger(app.get(PinoNestLogger))
  app.enableShutdownHooks([...SHUTDOWN_SIGNALS], { useProcessExit: true })
  app.get(SupervisorService).logStarted()
  return app
}

// main.ts를 직접 node로 띄우면 bootstrap()을 실행한다. 테스트에서 import하면 실행하지 않는다.
if (import.meta.main) {
  const app = await bootstrap()
  await app.get(JobConsumerService).waitForUnauthorized()
  await app.close()
  process.exit(UNAUTHORIZED_EXIT_CODE)
}
