// HTTP 접근 로그(pino-http): ROLE=api의 모든 요청(라우트 없음 404·가드 401·본문 파서 413 포함)을 응답 종료 시점에 한 줄로 남긴다.
// 허용 목록 필드(메서드·경로·상태·소요 초)와 request.id만 싣는다. 헤더·쿼리·본문·IP·원격 포트는 남기지 않는다.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { HttpStatus } from '@nestjs/common'
import type { Level, Logger } from 'pino'
import { type HttpLogger, pinoHttp } from 'pino-http'

/** Express가 붙이는 originalUrl(라우터 마운트 전 원래 대상)까지 읽는다 */
type AccessLogRequest = IncomingMessage & { originalUrl?: string }

interface AccessLogFields {
  'http.request.method': string
  'url.path': string
  'http.response.status_code': number
  'http.server.request.duration': number
}

/** pino-http가 성공·오류 객체 함수에 넘기는 값(그중 소요 ms만 쓴다) */
interface CompletedRequestValues {
  responseTime: number
}

const REQUEST_ID_KEY = 'request.id'
const MS_PER_SECOND = 1000
const ROOT_PATH = '/'
const QUERY_PREFIX = '?'
const UNKNOWN_METHOD = 'UNKNOWN'

/**
 * 접근 로그 미들웨어를 만든다. 요청 ID는 pino-http 기본 genReqId이고, 요청 로거(req.log)에는 request.id만 붙는다
 * (nestjs-pino useExisting이 그 로거를 요청 중 앱 로그에 잇는다)
 */
export function createAccessLogMiddleware(logger: Logger): HttpLogger<AccessLogRequest> {
  return pinoHttp<AccessLogRequest>({
    logger,
    quietReqLogger: true,
    quietResLogger: true,
    customAttributeKeys: { reqId: REQUEST_ID_KEY },
    customLogLevel: selectAccessLogLevel,
    customSuccessObject: (request, response, values: CompletedRequestValues) =>
      toAccessLogFields(request, response, values.responseTime),
    customErrorObject: (request, response, _error, values: CompletedRequestValues) =>
      toAccessLogFields(request, response, values.responseTime),
    customSuccessMessage: formatAccessLogMessage,
    customErrorMessage: formatAccessLogMessage,
  })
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

/** 상태 코드별 레벨: 5xx(와 응답 오류) → error, 4xx → warn, 그 외 → info */
function selectAccessLogLevel(
  _request: AccessLogRequest,
  response: ServerResponse,
  error?: Error,
): Level {
  if (error !== undefined || response.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) return 'error'
  if (response.statusCode >= HttpStatus.BAD_REQUEST) return 'warn'
  return 'info'
}

function toAccessLogFields(
  request: AccessLogRequest,
  response: ServerResponse,
  responseTimeMs: number,
): AccessLogFields {
  return {
    'http.request.method': request.method ?? UNKNOWN_METHOD,
    'url.path': readRequestPath(request),
    'http.response.status_code': response.statusCode,
    'http.server.request.duration': responseTimeMs / MS_PER_SECOND,
  }
}

/** `METHOD 경로 상태코드` */
function formatAccessLogMessage(request: AccessLogRequest, response: ServerResponse): string {
  return `${request.method ?? UNKNOWN_METHOD} ${readRequestPath(request)} ${response.statusCode}`
}

function readRequestPath(request: AccessLogRequest): string {
  return extractRequestPath(request.originalUrl ?? request.url)
}
