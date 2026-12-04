export const DEFAULT_API_BASE_URL = 'http://127.0.0.1:3001'
export const DEFAULT_HEALTH_TIMEOUT_MS = 2000

export interface ApiHealth {
  status: 'ok'
  bootId: string
  startedAt: string
}

export type ApiHealthFailureReason = 'unreachable' | 'timeout' | 'bad-status' | 'invalid-body'

export type ApiHealthResult =
  | { ok: true; url: string; health: ApiHealth }
  | { ok: false; reason: ApiHealthFailureReason; message: string }

export interface FetchApiHealthOptions {
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export function resolveApiBaseUrl(
  env: Partial<Record<string, string | undefined>> = process.env,
): string {
  const value = env.API_BASE_URL?.trim()
  return value ? value : DEFAULT_API_BASE_URL
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const UTC_ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** Date#toISOString() 형식의 실제 존재하는 UTC 시각만 허용한다(예: 2026-02-30 거절). */
function isStrictUtcIsoString(value: string): boolean {
  if (!UTC_ISO_8601.test(value)) return false
  const time = Date.parse(value)
  return !Number.isNaN(time) && new Date(time).toISOString() === value
}

function isApiHealth(value: unknown): value is ApiHealth {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const { status, bootId, startedAt } = value as Record<string, unknown>
  return (
    status === 'ok' &&
    typeof bootId === 'string' &&
    UUID_V4.test(bootId) &&
    typeof startedAt === 'string' &&
    isStrictUtcIsoString(startedAt)
  )
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
}

/** 서버 측에서 API의 GET /health를 매 요청마다 캐시 없이 조회한다. 예외를 던지지 않는다. */
export async function fetchApiHealth(
  options: FetchApiHealthOptions = {},
): Promise<ApiHealthResult> {
  const baseUrl = options.baseUrl ?? resolveApiBaseUrl()
  const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? fetch

  let url: string
  try {
    url = new URL('/health', baseUrl).toString()
  } catch {
    return {
      ok: false,
      reason: 'unreachable',
      message: 'API_BASE_URL 설정이 올바른 URL이 아닙니다.',
    }
  }

  let response: Response
  try {
    response = await fetchImpl(url, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    if (isTimeoutError(error)) {
      return {
        ok: false,
        reason: 'timeout',
        message: `API 응답이 ${timeoutMs}ms 안에 오지 않았습니다.`,
      }
    }
    return { ok: false, reason: 'unreachable', message: 'API 서버에 연결할 수 없습니다.' }
  }

  if (!response.ok) {
    return {
      ok: false,
      reason: 'bad-status',
      message: `API가 비정상 상태코드 ${response.status}를 반환했습니다.`,
    }
  }

  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    if (isTimeoutError(error)) {
      return {
        ok: false,
        reason: 'timeout',
        message: `API 응답이 ${timeoutMs}ms 안에 오지 않았습니다.`,
      }
    }
    return { ok: false, reason: 'invalid-body', message: 'API 응답이 JSON 형식이 아닙니다.' }
  }

  if (!isApiHealth(body)) {
    return {
      ok: false,
      reason: 'invalid-body',
      message: 'API 응답에 status·bootId·startedAt 형식이 맞지 않습니다.',
    }
  }

  return {
    ok: true,
    url,
    health: { status: body.status, bootId: body.bootId, startedAt: body.startedAt },
  }
}
