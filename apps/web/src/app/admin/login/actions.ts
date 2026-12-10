'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  ADMIN_HOME_PATH,
  ADMIN_LOGIN_PATH,
  ADMIN_SESSION_COOKIE,
  CREDENTIAL_MAX_LENGTH,
  createAdminSessionCookie,
  createExpiredAdminSessionCookie,
  type LoginFormState,
  loginAdmin,
  logoutAdmin,
} from '@/features/admin-auth/api/admin-auth'

// 서버 액션은 POST만 받고, Next가 Origin과 Host가 다르면 거부한다(교차 출처 보호).
// 입력값·토큰은 로그나 반환값에 싣지 않는다.

const MISSING_CREDENTIALS_MESSAGE = '아이디와 비밀번호를 입력하세요.'

/** 로그인: Nest에서 세션을 받아 HttpOnly 쿠키로 설정하고 관리자 홈으로 보낸다. 실패하면 고정 안내만 돌려준다 */
export async function loginAction(
  _state: LoginFormState,
  formData: FormData,
): Promise<LoginFormState> {
  const username = formData.get('username')
  const password = formData.get('password')
  if (typeof username !== 'string' || typeof password !== 'string') {
    return { message: MISSING_CREDENTIALS_MESSAGE }
  }
  if (
    !username.trim() ||
    !password ||
    username.length > CREDENTIAL_MAX_LENGTH ||
    password.length > CREDENTIAL_MAX_LENGTH
  ) {
    return { message: MISSING_CREDENTIALS_MESSAGE }
  }

  const result = await loginAdmin(username.trim(), password)
  if (!result.ok) return { message: result.message }

  ;(await cookies()).set(createAdminSessionCookie(result.token, result.expiresAt))
  redirect(ADMIN_HOME_PATH)
}

/** 로그아웃: 서버 세션을 폐기하고(실패해도 계속) 브라우저 쿠키를 지운 뒤 로그인으로 보낸다 */
export async function logoutAction(): Promise<void> {
  const cookieStore = await cookies()
  const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value
  if (token) await logoutAdmin(token)
  cookieStore.set(createExpiredAdminSessionCookie())
  redirect(ADMIN_LOGIN_PATH)
}
