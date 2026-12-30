// 잠시 뒤 다시 시도하라는 503: 응답에 Retry-After(초)를 싣고 본문·로그는 Nest 기본 예외 처리에 맡긴다.
import { type ArgumentsHost, Catch, ServiceUnavailableException } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'

interface HeaderResponse {
  setHeader(name: string, value: string): unknown
}

/** Service가 던지는 503. Retry-After 헤더는 RetryAfterFilter가 붙인다(Service는 헤더를 다루지 않는다) */
export class RetryLaterException extends ServiceUnavailableException {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(message)
  }
}

/** RetryLaterException을 쓰는 Controller에 `@UseFilters(RetryAfterFilter)`로 단다(Nest가 인스턴스를 만든다) */
@Catch(RetryLaterException)
export class RetryAfterFilter extends BaseExceptionFilter {
  override catch(exception: RetryLaterException, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<HeaderResponse>()
      .setHeader('Retry-After', String(exception.retryAfterSeconds))
    super.catch(exception, host)
  }
}
