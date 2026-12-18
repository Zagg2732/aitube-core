type FetchedResponse<T> = {
  data: T
  fetchedAt: Date
}

/** 가공 전 원본 응답 1건. API 키와 요청·응답 헤더는 담지 않는다(body의 키 문자열은 [REDACTED]). */
export interface RawLogEntry {
  resource: string
  params: Record<string, string>
  status: number
  ok: boolean
  body: unknown
  /** 응답 헤더는 받았지만 본문을 읽지 못한 경우의 사유(키 치환). 이때 body는 null, ok는 false. */
  bodyReadError?: string
  fetchedAt: Date
  durationMs: number
}

/** 원본 응답 저장소. reject하면 클라이언트는 결과를 돌려주지 않는다(fail-closed). */
export interface RawLogSink {
  save(entry: RawLogEntry): Promise<void>
}

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://www.googleapis.com/youtube/v3'
const API_KEY_FORMAT = /^[\x21-\x7E]+$/
const REDACTED = '[REDACTED]'
const QUOTA_EXCEEDED_STATUS = 403
const BAD_REQUEST_STATUS = 400

/** 403 quotaExceeded. 호출 측이 즉시 중단할지 판단할 수 있게 구분한다. */
export class YouTubeQuotaExceededError extends Error {}

export class YouTubePageTokenExpiredError extends Error {}

/** 원본 저장 실패. 호출 측이 API 오류와 구분해 즉시 중단할 수 있게 한다. */
export class RawLogSaveError extends Error {}

/**
 * 응답 본문을 읽지 못해 원본을 온전히 남길 수 없음. 실패 기록 저장 성공 여부와 무관하게 던진다.
 * RawLogSaveError를 상속하므로 호출 측의 같은 중단 조건(instanceof RawLogSaveError)에 걸린다.
 */
export class RawLogIncompleteError extends RawLogSaveError {}

/** 인증·원본 저장·오류 처리를 공유하는 YouTube Data API list 요청. */
export class YouTubeListClient {
  readonly #apiKey: string
  readonly #sink: RawLogSink
  readonly #fetchImpl: typeof fetch

  constructor(apiKey: string, sink: RawLogSink, fetchImpl: typeof fetch = fetch) {
    if (!API_KEY_FORMAT.test(apiKey)) {
      throw new Error(
        'YouTube API 키 형식이 올바르지 않습니다(공백·제어문자·비ASCII 불가, 값은 출력하지 않음).',
      )
    }
    this.#apiKey = apiKey
    this.#sink = sink
    this.#fetchImpl = fetchImpl
  }

  protected async fetchList<T>(
    resource: string,
    params: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<FetchedResponse<T>> {
    const url = new URL(`${BASE_URL}/${resource}`)
    url.search = new URLSearchParams(params).toString()
    const startedAt = performance.now()
    const fetchedAt = new Date()
    const searchPageToken = resource === 'search' ? params.pageToken : undefined
    const requestSecrets = searchPageToken ? [this.#apiKey, searchPageToken] : [this.#apiKey]
    const redactedParams = redactDeep(params, requestSecrets) as Record<string, string>
    // 요청 단계(헤더 생성·네트워크) 오류는 키 원문이 섞일 수 있어 치환한 메시지로 새로 만든다(cause 없음).
    // 응답이 없으므로 저장할 원본도 없다.
    let response: Response
    try {
      response = await this.#fetchImpl(url, { headers: { 'X-goog-api-key': this.#apiKey }, signal })
    } catch (error) {
      throw new Error(
        `YouTube ${resource}.list 요청 실패(요청 단계): ${redact(readErrorMessage(error), requestSecrets)}`,
      )
    }

    const { status: statusCode } = response
    // 본문 읽기 실패: 받은 정보만으로 기록을 시도한 뒤, 저장 성공 여부와 무관하게 수집을 중단시킨다.
    let text: string
    try {
      text = await response.text()
    } catch (error) {
      const reason = redact(readErrorMessage(error), requestSecrets)
      const saveFailure = await this.#save(
        {
          resource,
          params: redactedParams,
          status: statusCode,
          ok: false,
          body: null,
          bodyReadError: reason,
          fetchedAt,
          durationMs: Math.round(performance.now() - startedAt),
        },
        requestSecrets,
      )
      throw new RawLogIncompleteError(
        `YouTube ${resource}.list 응답 본문 읽기 실패(${statusCode}): ${reason}. 원본을 온전히 저장할 수 없어 수집을 중단합니다` +
          (saveFailure === null
            ? '(실패 기록은 저장됨).'
            : ` (실패 기록 저장도 실패: ${saveFailure}).`),
      )
    }
    const body = parseJsonOrText(text)
    const redactedBody = redactDeep(body, [this.#apiKey])
    const logSecrets =
      resource === 'search' ? searchLogSecrets(body, requestSecrets) : requestSecrets

    // 1) 오류 메시지를 만들기 전에 원본부터 저장한다. 키는 디코딩된 값(파싱 결과·params) 기준으로 제거한다.
    const saveFailure = await this.#save(
      {
        resource,
        params: redactedParams,
        status: statusCode,
        ok: response.ok,
        body: resource === 'search' ? redactDeep(body, logSecrets) : redactedBody,
        fetchedAt,
        durationMs: Math.round(performance.now() - startedAt),
      },
      logSecrets,
    )

    // 2) 저장 실패가 우선. 원본 예외는 cause로 붙이지 않는다(CLI 출력에 비밀이 남지 않게).
    const apiError = response.ok
      ? null
      : toApiError(resource, statusCode, body, searchPageToken !== undefined, logSecrets)
    if (saveFailure !== null) {
      throw new RawLogSaveError(
        apiError
          ? `원본 로그 저장 실패: ${saveFailure} (YouTube 응답 오류: ${apiError.message})`
          : `원본 로그 저장 실패: ${saveFailure}`,
      )
    }
    if (apiError) throw apiError
    if (typeof body === 'string') {
      throw new Error(`YouTube ${resource}.list 응답이 JSON이 아닙니다(${statusCode}).`)
    }
    // 호출자는 다음 검색 페이지를 요청할 수 있도록 원본 로그에서 가린 응답 토큰을 받는다.
    return { data: redactedBody as T, fetchedAt }
  }

  /** 저장을 시도하고, 실패하면 키를 치환한 사유 문자열을 돌려준다(성공이면 null). */
  async #save(entry: RawLogEntry, secrets: readonly string[]): Promise<string | null> {
    try {
      await this.#sink.save(entry)
      return null
    } catch (error) {
      return redact(readErrorMessage(error), secrets)
    }
  }
}

/**
 * 상태 코드·reason·details reason·Google 오류 message로 오류를 만든다(URL은 싣지 않음).
 * 본문 형식이 어긋나도 throw하지 않고 아는 필드만 쓴다. message에 키 문자열이 섞여 와도 [REDACTED]로 치환한다.
 */
function toApiError(
  resource: string,
  statusCode: number,
  parsed: unknown,
  hasSearchPageToken: boolean,
  secrets: readonly string[],
): Error {
  const error = asRecord(asRecord(parsed)?.error)
  const errors = Array.isArray(error?.errors) ? error.errors : []
  const reason = asNonEmptyString(asRecord(errors[0])?.reason)
  if (statusCode === QUOTA_EXCEEDED_STATUS && reason === 'quotaExceeded') {
    return new YouTubeQuotaExceededError(
      'YouTube API 일일 쿼터를 초과했습니다(403 quotaExceeded). 쿼터가 초기화된 뒤(태평양 시간 자정) 다시 시도하세요.',
    )
  }
  const details = (Array.isArray(error?.details) ? error.details : [])
    .map((detail) => asNonEmptyString(asRecord(detail)?.reason))
    .filter((detail) => detail !== undefined)
  if (
    hasSearchPageToken &&
    statusCode === BAD_REQUEST_STATUS &&
    isPageTokenRejection(errors, details)
  ) {
    return new YouTubePageTokenExpiredError('검색이 만료되었습니다. 첫 페이지부터 다시 수집하세요.')
  }
  const message = [
    `YouTube ${resource}.list 요청 실패: ${statusCode}`,
    reason,
    details.length > 0 ? `(${details.join(', ')})` : undefined,
    asNonEmptyString(error?.message),
  ]
    .filter(Boolean)
    .join(' ')
  return new Error(redact(message, secrets))
}

function isPageTokenRejection(errors: readonly unknown[], details: readonly string[]): boolean {
  return (
    errors.some((entry) => {
      const error = asRecord(entry)
      return error?.reason === 'invalidPageToken' || error?.location === 'pageToken'
    }) ||
    details.includes('INVALID_PAGE_TOKEN') ||
    details.includes('invalidPageToken')
  )
}

function searchLogSecrets(body: unknown, requestSecrets: readonly string[]): string[] {
  const search = asRecord(body)
  const pageTokens = [search?.nextPageToken, search?.prevPageToken].flatMap((value) => {
    const token = asNonEmptyString(value)
    return token === undefined ? [] : [token]
  })
  return [...requestSecrets, ...pageTokens]
}

function readErrorMessage(error: unknown): string {
  return String((error as Error)?.message ?? error)
}

function redact(text: string, secrets: readonly string[]): string {
  return secrets.reduce((value, secret) => value.replaceAll(secret, REDACTED), text)
}

/** 파싱된 값의 모든 문자열(객체 키 포함)에서 키를 [REDACTED]로 바꾼다. JSON 이스케이프로 온 키도 디코딩 후라 잡힌다. */
function redactDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return redact(value, secrets)
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [redact(key, secrets), redactDeep(item, secrets)]),
    )
  }
  return value
}

/** JSON이면 파싱 결과, 아니면 원문 문자열(원본 로그에 그대로 남긴다) */
function parseJsonOrText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function asRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}
