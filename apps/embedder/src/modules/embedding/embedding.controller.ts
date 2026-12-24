// HTTP 바인딩: 경로 분기, JSON 본문 읽기·형식 검증(외부 입력 경계), 서비스 오류 → 상태 코드. 업무 판단은 서비스에 있다.
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  MAX_BATCH_SIZE,
  MAX_TEXT_LENGTH,
  TEXT_KINDS,
  type TextKind,
} from './domain/embedding-limits.js'
import {
  EmbedderUnavailableError,
  type EmbeddingService,
  TokenLimitExceededError,
} from './embedding.service.js'

export interface TextsRequest {
  readonly kind: TextKind
  readonly texts: string[]
}

/** 접근 로그에 싣는 요청 요약(텍스트 본문 없음). 예상 밖 오류는 오류 이름만 싣는다 */
export interface RequestSummary {
  /** 알려진 경로(/health·/embed·/tokenize) 또는 'unknown'(임의 요청 대상을 로그에 싣지 않는다) */
  readonly path: string
  readonly status: number
  readonly kind?: TextKind
  readonly count?: number
  readonly errorType?: string
}

/** 라우트 처리 결과(경로는 respond가 붙인다) */
type RouteResult = Omit<RequestSummary, 'path'>

/** 400(형식)·413(본문 크기): 메시지는 고정 문구만(입력 값을 싣지 않는다) */
class BadRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

const STATUS_OK = 200
const STATUS_BAD_REQUEST = 400
const STATUS_NOT_FOUND = 404
const STATUS_METHOD_NOT_ALLOWED = 405
const STATUS_PAYLOAD_TOO_LARGE = 413
const STATUS_UNPROCESSABLE = 422
const STATUS_INTERNAL_ERROR = 500
const STATUS_UNAVAILABLE = 503
/** 32개 × 8192자 × UTF-8 최대 4바이트(약 1MiB)에 JSON 따옴표·이스케이프 여유 */
const MAX_BODY_BYTES = 2_097_152 // 2 MiB
/** 503 뒤 다시 보낼 때까지(초): 32×480 배치 하나가 끝나는 시간 정도 */
const RETRY_AFTER_SECONDS = '5'
const JSON_CONTENT_TYPE = 'application/json'
const KNOWN_PATHS: readonly string[] = ['/health', '/embed', '/tokenize']
const UNKNOWN_PATH = 'unknown'
const QUERY_SEPARATOR = '?'

export class EmbeddingController {
  constructor(private readonly service: EmbeddingService) {}

  /** 요청 하나를 끝까지 응답하고 로그용 요약을 돌려준다. 예상 밖 오류는 500(본문에 원인 없음) */
  async respond(request: IncomingMessage, response: ServerResponse): Promise<RequestSummary> {
    // 요청 대상은 여기서 한 번만 읽는다. URL 파서를 쓰지 않아 어떤 요청 대상(absolute-form·깨진 문자열)에도 던지지 않는다
    const [pathname] = (request.url ?? '/').split(QUERY_SEPARATOR)
    const path = KNOWN_PATHS.includes(pathname) ? pathname : UNKNOWN_PATH
    try {
      return { path, ...(await this.#route(request.method, path, request, response)) }
    } catch (error) {
      const errorType = error instanceof Error ? error.name : typeof error
      if (response.headersSent) {
        response.destroy()
        return { path, status: STATUS_INTERNAL_ERROR, errorType }
      }
      return {
        path,
        ...writeJson(response, STATUS_INTERNAL_ERROR, { error: 'internal' }),
        errorType,
      }
    }
  }

  async #route(
    method: string | undefined,
    path: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<RouteResult> {
    const route = `${method} ${path}`
    if (route === 'GET /health') {
      const status = this.service.isReady ? STATUS_OK : STATUS_UNAVAILABLE
      return writeJson(response, status, { status: this.service.isReady ? 'ok' : 'loading' })
    }
    if (route !== 'POST /embed' && route !== 'POST /tokenize') {
      return path !== UNKNOWN_PATH
        ? writeJson(response, STATUS_METHOD_NOT_ALLOWED, { error: 'method-not-allowed' })
        : writeJson(response, STATUS_NOT_FOUND, { error: 'not-found' })
    }
    let body: TextsRequest
    try {
      body = parseTextsRequest(await readBody(request))
    } catch (error) {
      if (!(error instanceof BadRequestError)) {
        throw error
      }
      return writeJson(response, error.status, { error: 'invalid-request', message: error.message })
    }
    const summary = { kind: body.kind, count: body.texts.length }
    try {
      const result =
        route === 'POST /embed'
          ? await this.service.embed(body.kind, body.texts)
          : this.service.countTokens(body.kind, body.texts)
      return { ...writeJson(response, STATUS_OK, result), ...summary }
    } catch (error) {
      return { ...writeServiceError(response, error), ...summary }
    }
  }
}

function writeServiceError(response: ServerResponse, error: unknown): RouteResult {
  if (error instanceof TokenLimitExceededError) {
    return writeJson(response, STATUS_UNPROCESSABLE, {
      error: 'token-limit-exceeded',
      index: error.index,
      tokens: error.tokens,
      limit: error.limit,
    })
  }
  if (error instanceof EmbedderUnavailableError) {
    response.setHeader('retry-after', RETRY_AFTER_SECONDS)
    return writeJson(response, STATUS_UNAVAILABLE, { error: error.reason })
  }
  throw error
}

/** 본문을 한도까지만 읽는다. 넘으면 나머지를 읽지 않고 413 */
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) {
      throw new BadRequestError(STATUS_PAYLOAD_TOO_LARGE, `본문은 ${MAX_BODY_BYTES}바이트 이하`)
    }
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** { kind: 'query'|'passage', texts: string[] }만 받는다. 개수 1~32, 각 텍스트 공백 아닌 1~8192자 */
function parseTextsRequest(raw: string): TextsRequest {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new BadRequestError(STATUS_BAD_REQUEST, '본문은 JSON이어야 합니다')
  }
  const candidate = (parsed ?? {}) as { kind?: unknown; texts?: unknown }
  if (!TEXT_KINDS.includes(candidate.kind as TextKind)) {
    throw new BadRequestError(STATUS_BAD_REQUEST, 'kind는 query 또는 passage')
  }
  const texts = candidate.texts
  if (!Array.isArray(texts) || texts.length === 0 || texts.length > MAX_BATCH_SIZE) {
    throw new BadRequestError(STATUS_BAD_REQUEST, `texts는 1~${MAX_BATCH_SIZE}개 문자열 배열`)
  }
  const invalidIndex = texts.findIndex(
    (text) => typeof text !== 'string' || text.trim() === '' || text.length > MAX_TEXT_LENGTH,
  )
  if (invalidIndex >= 0) {
    throw new BadRequestError(
      STATUS_BAD_REQUEST,
      `texts[${invalidIndex}]는 공백이 아닌 1~${MAX_TEXT_LENGTH}자 문자열`,
    )
  }
  return { kind: candidate.kind as TextKind, texts }
}

function writeJson(response: ServerResponse, status: number, payload: unknown): RouteResult {
  response.writeHead(status, { 'content-type': JSON_CONTENT_TYPE })
  response.end(JSON.stringify(payload))
  return { status }
}
