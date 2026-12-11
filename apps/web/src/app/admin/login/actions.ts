'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { loginAdmin } from '@/features/admin-auth/api/admin-auth'
import { ADMIN_HOME_PATH, toAdminSessionCookie } from '@/features/admin-auth/api/session'
import { CREDENTIAL_MAX_LENGTH, type LoginFormState } from '@/features/admin-auth/model/login-form'

// 서버 액션은 POST만 받고, Next가 Origin과 Host가 다르면 거부한다(교차 출처 보호).
// 입력값·토큰은 로그나 반환값에 싣지 않는다.

const MISSING_CREDENTIALS_MESSAGE = '아이디와 비밀번호를 입력하세요.'
const INVALID_LOGIN_RESPONSE_MESSAGE = '로그인 응답 형식이 올바르지 않습니다.'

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
  const cookie = toAdminSessionCookie(result.body)
  if (!cookie) return { message: INVALID_LOGIN_RESPONSE_MESSAGE }

  ;(await cookies()).set(cookie)
  redirect(ADMIN_HOME_PATH)
}
