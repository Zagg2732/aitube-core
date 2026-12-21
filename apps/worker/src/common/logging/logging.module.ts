import type { DynamicModule } from '@nestjs/common'
import { LoggerModule, type Params } from 'nestjs-pino'
import { createWorkerLogger } from './log-format.js'

/** Nest Logger(파사드) 출력을 pino 한 줄 JSON으로 보내는 모듈(main.ts가 app.useLogger로 설치한다). HTTP가 없어 접근 로그는 없다 */
export function createLoggingModule(): DynamicModule {
  return LoggerModule.forRootAsync({
    useFactory: (): Params => ({ pinoHttp: { logger: createWorkerLogger() } }),
  })
}
