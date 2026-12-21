// 관리자 세션 판정과 세션 쿠키. 세션 토큰은 HttpOnly 쿠키로만 브라우저에 두고, 서버 측에서만 Bearer로 보낸다.
import 'server-only'
import { ADMIN_SESSION_COOKIE } from '../../../lib/admin-session'
import { type AdminLoginResponse, fetchAdminSession } from './admin-auth'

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

/** 관리자 홈 = 사이드바 "채널 판정" 진입 화면(2차 판정) */
export const ADMIN_HOME_PATH = '/admin/review'

/** 세션 쿠키는 /admin 아래 요청에만 실린다 */
const ADMIN_COOKIE_PATH = '/admin'
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

/** 쿠키 토큰의 세션 상태. 토큰이 없거나 형식이 다르면 요청하지 않고 invalid */
export async function readAdminSessionState(token: string | undefined): Promise<AdminSessionState> {
  if (!isSessionToken(token)) return 'invalid'
  const result = await fetchAdminSession(token)
  if (result.ok) return 'valid'
  return result.failure === 'unauthorized' ? 'invalid' : 'unavailable'
}

/** 로그인 응답 → 세션 쿠키. 토큰·만료 시각이 없거나 형식이 다르면 null(쿠키에 쓰지 않는다) */
export function toAdminSessionCookie(body: AdminLoginResponse): AdminSessionCookie | null {
  if (!body || !isSessionToken(body.token) || typeof body.expiresAt !== 'string') return null
  const expiresAt = new Date(body.expiresAt)
  if (Number.isNaN(expiresAt.getTime())) return null
  return createAdminSessionCookie(body.token, expiresAt)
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

/** 요청 헤더에 넣기 전 쿠키 토큰 형식 확인(세션 판정·로그아웃이 같이 쓴다) */
export function isSessionToken(value: unknown): value is string {
  return typeof value === 'string' && SESSION_TOKEN_PATTERN.test(value)
}
