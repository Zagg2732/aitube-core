// HTTP 요청 완료(finish) 로그 미들웨어: ROLE=api HTTP 앱에서 모든 요청(라우트 없음 404·가드 401·본문 파서 413 포함)을
// 응답 종료 시점에 `METHOD 경로 상태코드 Nms` 한 줄로 남긴다. 쿼리 문자열·헤더·요청/응답 본문·IP는 남기지 않는다.
import { HttpStatus, Logger } from '@nestjs/common'

export interface RequestLogger {
  log(message: string): void
  warn(message: string): void
  error(message: string): void
}

export interface LoggedHttpRequest {
  method?: string
  url?: string
  originalUrl?: string
}

export interface LoggedHttpResponse {
  statusCode: number
  once(event: 'finish', listener: () => void): unknown
}

export type RequestLogMiddleware = (
  request: LoggedHttpRequest,
  response: LoggedHttpResponse,
  next: () => void,
) => void

type MonotonicClock = () => number

const DEFAULT_LOGGER_CONTEXT = 'HttpRequest'
const ROOT_PATH = '/'
const QUERY_PREFIX = '?'
const UNKNOWN_METHOD = 'UNKNOWN'

/**
 * 응답 종료(finish) 시점에 요청 한 줄을 남기는 Express 호환 미들웨어를 만든다.
 * 2xx·3xx는 log, 4xx는 warn, 5xx는 error. 쿼리 문자열·헤더·본문·IP는 기록하지 않는다.
 */
export function createRequestLogMiddleware(
  logger: RequestLogger = new Logger(DEFAULT_LOGGER_CONTEXT),
  now: MonotonicClock = () => performance.now(),
): RequestLogMiddleware {
  return function logCompletedRequest(request, response, next) {
    const startedAt = now()
    const method = request.method ?? UNKNOWN_METHOD
    const requestPath = extractRequestPath(request.originalUrl ?? request.url)
    response.once('finish', () => {
      const elapsedMs = Math.max(0, Math.round(now() - startedAt))
      const line = `${method} ${requestPath} ${response.statusCode} ${elapsedMs}ms`
      writeRequestLog(logger, response.statusCode, line)
    })
    next()
  }
}

/**
 * 요청 대상에서 로그용 경로만 돌려준다.
 * `/`로 시작하는 일반 형식(origin-form)은 첫 `?` 앞까지 철자 그대로 유지하고,
 * 그 밖의 절대 형식은 URL로 해석해 호스트·사용자 정보·쿼리를 뺀 pathname만 돌려준다.
 */
export function extractRequestPath(url: string | undefined): string {
  if (!url) return ROOT_PATH
  if (url.startsWith(ROOT_PATH)) {
    const queryIndex = url.indexOf(QUERY_PREFIX)
    return queryIndex === -1 ? url : url.slice(0, queryIndex)
  }
  return URL.parse(url)?.pathname ?? ROOT_PATH
}

/** 상태 코드별 로그 수준: 5xx → error, 4xx → warn, 그 외(2xx·3xx) → log */
function writeRequestLog(logger: RequestLogger, statusCode: number, line: string): void {
  if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
    logger.error(line)
    return
  }
  if (statusCode >= HttpStatus.BAD_REQUEST) {
    logger.warn(line)
    return
  }
  logger.log(line)
}
