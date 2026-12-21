import type { DynamicModule } from '@nestjs/common'
import { LoggerModule, type Params } from 'nestjs-pino'
import type { Logger } from 'pino'
import { type ApiServiceName, createAppLogger } from './log-format.js'

/** 앱 루트 pino 로거 DI 토큰: main.ts의 접근 로그가 같은 로거를 쓴다. 시험은 출력을 모으는 로거로 바꾼다 */
export const APP_LOGGER = Symbol('APP_LOGGER')

/**
 * Nest Logger(파사드) 출력을 pino 한 줄 JSON으로 보내는 모듈(main.ts가 app.useLogger로 설치한다).
 * useExisting: 접근 로그(pino-http)는 본문 파서(413·400)보다 먼저 걸려야 해서 Nest 모듈 미들웨어가 아니라
 * main.ts가 app.use로 등록한다. 이 모듈은 그 요청 로거(request.id)를 요청 중의 앱 로그에 잇기만 하고 두 번째 접근 로그를 만들지 않는다
 */
export function createLoggingModule(serviceName: ApiServiceName): DynamicModule {
  return LoggerModule.forRootAsync({
    providers: [{ provide: APP_LOGGER, useFactory: (): Logger => createAppLogger(serviceName) }],
    inject: [APP_LOGGER],
    useFactory: (logger: Logger): Params => ({ pinoHttp: { logger }, useExisting: true }),
  })
}
