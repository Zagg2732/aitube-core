// 관리자 로그인·로그아웃·세션 확인 HTTP 호출(Next 서버 → Nest API). 결과는 전송 클라이언트의 ApiResult 그대로다.
// 자격증명·토큰은 로그·오류 메시지에 싣지 않는다. 쿠키 변환과 세션 판정은 ./session.ts가 맡는다.
import 'server-only'
import type { ApiMessages, ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi, sendAdminApi } from '../../../lib/admin-api-client'
import { requestApi } from '../../../lib/api-client'

/** 로그인 응답. 쿠키에 쓰기 전(보안 싱크) ./session.ts가 존재와 형식을 확인한다 */
export type AdminLoginResponse = { token?: unknown; expiresAt?: unknown } | null

export interface AdminSessionResponse {
  expiresAt: string
}

/** 상태코드별 고정 안내(응답 원문·입력값을 싣지 않음) */
const LOGIN_MESSAGES: ApiMessages = {
  byStatus: {
    [HttpStatus.BAD_REQUEST]: '아이디와 비밀번호를 입력하세요.',
    [HttpStatus.UNAUTHORIZED]: '아이디 또는 비밀번호가 올바르지 않습니다.',
    [HttpStatus.TOO_MANY_REQUESTS]: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.',
    [HttpStatus.SERVICE_UNAVAILABLE]: '관리자 로그인이 설정되지 않았습니다.',
  },
  otherStatus: (status) => `로그인 API가 오류 상태코드(${status})를 반환했습니다.`,
  unreachable: '로그인 API에 연결할 수 없습니다.',
}

/** POST /admin/auth/login */
export function loginAdmin(
  username: string,
  password: string,
): Promise<ApiResult<AdminLoginResponse>> {
  return requestApi(
    {
      path: '/admin/auth/login',
      method: 'POST',
      body: { username, password },
      cache: 'no-store',
    },
    LOGIN_MESSAGES,
  )
}

/** POST /admin/auth/logout(서버 세션 폐기, 204) */
export function logoutAdmin(token: string): Promise<ApiResult<undefined>> {
  return sendAdminApi(token, { path: '/admin/auth/logout', method: 'POST' })
}

/** GET /admin/auth/session */
export function fetchAdminSession(token: string): Promise<ApiResult<AdminSessionResponse>> {
  return requestAdminApi(token, { path: '/admin/auth/session' })
}
