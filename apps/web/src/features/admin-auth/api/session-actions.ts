'use server'

// 관리자 세션 서버 액션(보호 레이아웃이 쓴다). 서버 액션은 POST만 받고, Next가 Origin과 Host가 다르면 거부한다.
import 'server-only'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { ADMIN_LOGIN_PATH, readAdminToken } from '../../../lib/admin-session'
import { logoutAdmin } from './admin-auth'
import { createExpiredAdminSessionCookie, isSessionToken } from './session'

/** 로그아웃: 서버 세션을 폐기하고(실패해도 서버 세션은 만료 시각에 사라진다) 브라우저 쿠키를 지운 뒤 로그인으로 보낸다 */
export async function logoutAction(): Promise<void> {
  const token = await readAdminToken()
  if (isSessionToken(token)) await logoutAdmin(token)
  ;(await cookies()).set(createExpiredAdminSessionCookie())
  redirect(ADMIN_LOGIN_PATH)
}
