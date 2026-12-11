// 관리자 세션 쿠키 읽기. 여러 feature(admin-auth·discovery)의 page·액션이 같은 세션 확인을 쓴다.
import 'server-only'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

export const ADMIN_SESSION_COOKIE = 'aitube_admin_session'
export const ADMIN_LOGIN_PATH = '/admin/login'

/** 요청 쿠키의 관리자 세션 토큰. 없으면 undefined */
export async function readAdminToken(): Promise<string | undefined> {
  return (await cookies()).get(ADMIN_SESSION_COOKIE)?.value
}

/** 보호된 관리자 page·액션의 세션 확인. 토큰이 없으면 로그인으로 보낸다 */
export async function requireAdminToken(): Promise<string> {
  const token = await readAdminToken()
  if (!token) redirect(ADMIN_LOGIN_PATH)
  return token
}
