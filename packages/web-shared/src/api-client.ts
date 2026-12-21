// 우리 API 전송 핵심(경로·토큰을 모른다). 기준 URL, JSON 본문, 연결 실패·오류 상태·비-JSON 응답을 한 곳에서 처리한다.
// 응답 본문은 계약 타입으로 단언하고 다시 검사하지 않는다(웹 앱과 api는 같은 커밋으로 함께 배포한다).
// 응답 없음·5xx·성공 상태의 비-JSON만 앱 로거에 error 한 줄로 남긴다. 4xx는 정상 흐름이라 남기지 않는다(api 접근 로그가 남김).
import 'server-only'
import type { Logger } from 'pino'
import { HttpStatus } from './http-status'
import { toUrlPath } from './server-logger'

export type ApiFailure<ErrorBody = never> =
  | { failure: 'unauthorized' | 'unreachable' }
  | { failure: 'http'; status: number; errorBody?: ErrorBody }

export type ApiResult<T, ErrorBody = never> =
  | { ok: true; body: T }
  | ({ ok: false; message: string } & ApiFailure<ErrorBody>)

export interface ApiRequest {
  /** 기준 URL 뒤의 경로(쿼리 포함) */
  path: string
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** JSON으로 보낼 본문 */
  body?: unknown
  headers?: Record<string, string>
  cache?: RequestCache
  /** Next 데이터 캐시 유지 시간(초). 공개 조회만 쓴다 */
  revalidate?: number
  signal?: AbortSignal
  jsonErrorStatus?: number
}

/** 엔드포인트 고유 안내. 실패 종류(failure)는 같고 화면 문구만 호출별로 정한다. 없는 항목은 공용 문구를 쓴다 */
export interface ApiMessages {
  /** 상태 코드별 고정 안내 */
  byStatus?: Partial<Record<number, string>>
  /** byStatus에 없는 오류 상태의 안내 */
  otherStatus?: (status: number) => string
  /** 연결 실패. 응답을 해석하지 못한 경우(결과를 모름)도 따로 정하지 않으면 이 안내를 쓴다 */
  unreachable?: string
  /** 제한 시간(signal) 초과 */
  timeout?: string
  /** API_BASE_URL이 URL 형식이 아님 */
  invalidBaseUrl?: string
  /** 성공 상태인데 본문이 JSON이 아님 */
  invalidJson?: string
}

/** 앱 로거에 묶인 전송 함수 한 벌. 토큰을 붙이는 클라이언트는 이 위에 얹는다 */
export interface ApiClient {
  /** JSON 응답을 받는 호출. 예상된 실패(연결·오류 상태·빈 본문·비-JSON)는 예외 대신 결과로 돌려준다 */
  requestApi<T, ErrorBody = never>(
    request: ApiRequest,
    messages?: ApiMessages,
  ): Promise<ApiResult<T, ErrorBody>>
  /** 응답 본문이 없는 호출(예: 로그아웃 204). 2xx면 본문을 읽지 않고 성공이다 */
  sendApi(request: ApiRequest, messages?: ApiMessages): Promise<ApiResult<undefined>>
}

type ApiFailureResult<ErrorBody = never> = Extract<ApiResult<never, ErrorBody>, { ok: false }>
type SendResult = { ok: true; response: Response } | ApiFailureResult
/** 로그의 error.type: 결과의 failure보다 원인을 자세히 나눈다 */
type ApiErrorType = UnreachableErrorType | 'invalid-base-url' | 'invalid-json' | 'http'
/** 응답이 없거나 본문을 끝까지 받지 못한 실패 */
type UnreachableErrorType = 'unreachable' | 'timeout'

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:3001'
const UNREACHABLE_MESSAGE = 'API에 연결할 수 없습니다.'
const DEFAULT_METHOD = 'GET'

/** 앱마다 서버 루트 로거 하나로 전송 함수를 만든다(실패 로그의 service.name이 앱 것이 된다) */
export function createApiClient(logger: Logger): ApiClient {
  return {
    requestApi<T, ErrorBody = never>(request: ApiRequest, messages?: ApiMessages) {
      return requestJson<T, ErrorBody>(logger, request, messages)
    },
    sendApi(request: ApiRequest, messages?: ApiMessages) {
      return sendWithoutBody(logger, request, messages)
    },
  }
}

async function requestJson<T, ErrorBody>(
  logger: Logger,
  request: ApiRequest,
  messages: ApiMessages = {},
): Promise<ApiResult<T, ErrorBody>> {
  const sent = await sendRequest(logger, request, messages)
  if (!sent.ok) return sent
  if (!sent.response.ok) {
    const failure = toHttpFailure(sent.response.status, messages)
    if (sent.response.status !== request.jsonErrorStatus) return failure
    const errorBody = (await sent.response.json().catch(() => undefined)) as ErrorBody | undefined
    return { ...failure, errorBody }
  }
  try {
    return { ok: true, body: (await sent.response.json()) as T }
  } catch (error) {
    // 본문 읽기 중 끊김·시간 초과는 연결 실패, 해석 실패(빈 본문 포함)만 비-JSON 응답이다
    if (!(error instanceof SyntaxError)) {
      const errorType = toUnreachableErrorType(error)
      logApiFailure(logger, request, errorType, sent.response.status)
      return toUnreachableFailure(errorType, messages)
    }
    logApiFailure(logger, request, 'invalid-json', sent.response.status)
    return {
      ok: false,
      failure: 'http',
      status: sent.response.status,
      message: messages.invalidJson ?? messages.unreachable ?? UNREACHABLE_MESSAGE,
    }
  }
}

async function sendWithoutBody(
  logger: Logger,
  request: ApiRequest,
  messages: ApiMessages = {},
): Promise<ApiResult<undefined>> {
  const sent = await sendRequest(logger, request, messages)
  if (!sent.ok) return sent
  if (!sent.response.ok) return toHttpFailure(sent.response.status, messages)
  await sent.response.body?.cancel().catch(() => {})
  return { ok: true, body: undefined }
}

async function sendRequest(
  logger: Logger,
  request: ApiRequest,
  messages: ApiMessages,
): Promise<SendResult> {
  let url: URL
  try {
    url = new URL(request.path, resolveApiBaseUrl())
  } catch {
    logApiFailure(logger, request, 'invalid-base-url')
    return {
      ok: false,
      failure: 'unreachable',
      message: messages.invalidBaseUrl ?? messages.unreachable ?? UNREACHABLE_MESSAGE,
    }
  }
  let response: Response
  try {
    response = await fetch(url, toRequestInit(request))
  } catch (error) {
    const errorType = toUnreachableErrorType(error)
    logApiFailure(logger, request, errorType)
    return toUnreachableFailure(errorType, messages)
  }
  if (response.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
    logApiFailure(logger, request, 'http', response.status)
  }
  return { ok: true, response }
}

function toHttpFailure(status: number, messages: ApiMessages) {
  return {
    ok: false as const,
    failure: 'http' as const,
    status,
    message:
      messages.byStatus?.[status] ??
      messages.otherStatus?.(status) ??
      `API가 오류 상태코드(${status})를 반환했습니다.`,
  }
}

function toUnreachableFailure(
  errorType: UnreachableErrorType,
  messages: ApiMessages,
): ApiFailureResult {
  const isTimeout = errorType === 'timeout'
  return {
    ok: false,
    failure: 'unreachable',
    message:
      (isTimeout ? messages.timeout : undefined) ?? messages.unreachable ?? UNREACHABLE_MESSAGE,
  }
}

function toUnreachableErrorType(error: unknown): UnreachableErrorType {
  // AbortSignal.timeout이 끊은 요청·본문 읽기는 TimeoutError로 끝난다
  return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable'
}

/** api 호출 실패 한 줄. 헤더(관리자 토큰)·본문·기준 URL·쿼리는 싣지 않는다 */
function logApiFailure(
  logger: Logger,
  request: ApiRequest,
  errorType: ApiErrorType,
  status?: number,
): void {
  logger.error(
    {
      'http.request.method': request.method ?? DEFAULT_METHOD,
      'url.path': toUrlPath(request.path),
      'http.response.status_code': status,
      'error.type': errorType,
    },
    'api 호출 실패',
  )
}

/** 서버 측 API 주소. API_BASE_URL이 없거나 공백뿐이면 로컬 기본 주소를 쓴다 */
function resolveApiBaseUrl(): string {
  return process.env.API_BASE_URL?.trim() || DEFAULT_API_BASE_URL
}

function toRequestInit(request: ApiRequest): RequestInit {
  const init: RequestInit = {
    method: request.method,
    headers: request.headers,
    cache: request.cache,
    next: request.revalidate === undefined ? undefined : { revalidate: request.revalidate },
    signal: request.signal,
  }
  if (request.body === undefined) return init
  return {
    ...init,
    headers: { ...request.headers, 'content-type': 'application/json' },
    body: JSON.stringify(request.body),
  }
}
