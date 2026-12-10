// 관리자 로그인·로그아웃·세션 확인(Next 서버 → Nest API). 세션 토큰은 HttpOnly 쿠키로만 브라우저에 두고,
// 서버 측에서 Authorization: Bearer로 허용된 Nest 관리자 경로에만 전달한다. 자격증명·토큰은 로그·오류 메시지에 싣지 않는다.
import { resolveApiBaseUrl } from '../../../lib/api-base-url'
import { HttpStatus } from '../../../lib/http-status'

/** 로그인 폼 상태(서버 액션 반환값). 실패 안내만 담는다 */
export type LoginFormState = { message: string } | undefined

export type AdminLoginResult =
  | { ok: true; token: string; expiresAt: Date }
  | { ok: false; message: string }

export type AdminSessionState = 'valid' | 'invalid' | 'unavailable'

export interface AdminSessionCookie {
  name: string
  value: string
  httpOnly: true
  sameSite: 'strict'
  secure: boolean
  path: string
  expires: Date
}

interface AdminAuthOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
}

interface ResolvedAdminAuthOptions {
  baseUrl: string
  fetchImpl: typeof fetch
}

export const ADMIN_SESSION_COOKIE = 'aitube_admin_session'
export const ADMIN_LOGIN_PATH = '/admin/login'
export const ADMIN_HOME_PATH = '/admin/discovery'
/** 아이디·비밀번호 입력 최대 길이(폼 maxLength와 서버 액션 검사가 같이 쓴다) */
export const CREDENTIAL_MAX_LENGTH = 256

/** 세션 쿠키는 /admin 아래 요청에만 실린다 */
const ADMIN_COOKIE_PATH = '/admin'
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

/** 상태코드별 고정 안내(응답 원문·입력값을 싣지 않음) */
const LOGIN_MESSAGES: Record<number, string> = {
  400: '아이디와 비밀번호를 입력하세요.',
  401: '아이디 또는 비밀번호가 올바르지 않습니다.',
  429: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.',
  503: '관리자 로그인이 설정되지 않았습니다.',
}

/** POST /admin/auth/login. 예외를 던지지 않는다 */
export async function loginAdmin(
  username: string,
  password: string,
  options: AdminAuthOptions = {},
): Promise<AdminLoginResult> {
  const { baseUrl, fetchImpl } = resolveAdminAuthOptions(options)
  try {
    const response = await fetchImpl(new URL('/admin/auth/login', baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
      cache: 'no-store',
    })
    if (!response.ok) {
      return {
        ok: false,
        message:
          LOGIN_MESSAGES[response.status] ??
          `로그인 API가 오류 상태코드(${response.status})를 반환했습니다.`,
      }
    }
    const body = (await response.json()) as { token?: unknown; expiresAt?: unknown }
    const expiresAt = new Date(typeof body.expiresAt === 'string' ? body.expiresAt : Number.NaN)
    if (!isSessionToken(body.token) || Number.isNaN(expiresAt.getTime())) {
      return { ok: false, message: '로그인 응답 형식이 올바르지 않습니다.' }
    }
    return { ok: true, token: body.token, expiresAt }
  } catch {
    return { ok: false, message: '로그인 API에 연결할 수 없습니다.' }
  }
}

/** POST /admin/auth/logout(서버 세션 폐기). 실패해도 던지지 않는다(쿠키는 호출 측이 지운다) */
export async function logoutAdmin(token: string, options: AdminAuthOptions = {}): Promise<void> {
  if (!isSessionToken(token)) return
  const { baseUrl, fetchImpl } = resolveAdminAuthOptions(options)
  try {
    await fetchImpl(new URL('/admin/auth/logout', baseUrl), {
      method: 'POST',
      headers: toBearerHeader(token),
      cache: 'no-store',
    })
  } catch {
    // 연결 실패: 서버 세션은 만료 시각에 사라진다
  }
}

/** GET /admin/auth/session. 토큰이 없거나 형식이 다르면 요청하지 않고 invalid */
export async function fetchAdminSessionState(
  token: string | undefined,
  options: AdminAuthOptions = {},
): Promise<AdminSessionState> {
  if (!isSessionToken(token)) return 'invalid'
  const { baseUrl, fetchImpl } = resolveAdminAuthOptions(options)
  try {
    const response = await fetchImpl(new URL('/admin/auth/session', baseUrl), {
      headers: toBearerHeader(token),
      cache: 'no-store',
    })
    if (response.ok) return 'valid'
    return response.status === HttpStatus.UNAUTHORIZED ? 'invalid' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/**
 * 세션 쿠키 설정값. HttpOnly(스크립트 접근 차단)·SameSite=Strict(교차 사이트 요청에 미첨부)·Path=/admin,
 * 만료는 서버 세션과 같다. Secure는 실제 배포(NODE_ENV=production)에서 켠다.
 */
export function createAdminSessionCookie(
  token: string,
  expiresAt: Date,
  isProduction = process.env.NODE_ENV === 'production',
): AdminSessionCookie {
  return {
    name: ADMIN_SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: 'strict',
    secure: isProduction,
    path: ADMIN_COOKIE_PATH,
    expires: expiresAt,
  }
}

/** 로그아웃 때 브라우저 쿠키를 지우는 설정값(같은 이름·경로, 과거 만료) */
export function createExpiredAdminSessionCookie(
  isProduction = process.env.NODE_ENV === 'production',
): AdminSessionCookie {
  return createAdminSessionCookie('', new Date(0), isProduction)
}

function isSessionToken(value: unknown): value is string {
  return typeof value === 'string' && SESSION_TOKEN_PATTERN.test(value)
}

function resolveAdminAuthOptions(options: AdminAuthOptions): ResolvedAdminAuthOptions {
  return {
    baseUrl: options.baseUrl ?? resolveApiBaseUrl(),
    fetchImpl: options.fetchImpl ?? fetch,
  }
}

function toBearerHeader(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` }
}
