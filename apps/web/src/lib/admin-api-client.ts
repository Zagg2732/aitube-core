// 관리자 API 전송 클라이언트. 세션 토큰을 Bearer로 붙여 캐시 없이 보낸다. 토큰은 결과·오류 문구에 싣지 않는다.
import 'server-only'
import type { ApiMessages, ApiRequest, ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestApi, sendApi } from './api-client'

// 관리자 호출은 항상 캐시 없이 보낸다(no-store)
type AdminApiRequest = Omit<ApiRequest, 'cache' | 'revalidate'>

const UNAUTHORIZED_MESSAGE = '관리자 로그인이 필요합니다.'

/** JSON 응답을 받는 관리자 호출. 401은 세션 만료·폐기라 unauthorized로 돌려준다(호출 측이 로그인으로 보낸다) */
export async function requestAdminApi<T, ErrorBody = never>(
  token: string,
  request: AdminApiRequest,
  messages?: ApiMessages,
): Promise<ApiResult<T, ErrorBody>> {
  return toAdminResult(await requestApi<T, ErrorBody>(toAdminRequest(token, request), messages))
}

/** 응답 본문이 없는 관리자 호출(예: 로그아웃) */
export async function sendAdminApi(
  token: string,
  request: AdminApiRequest,
  messages?: ApiMessages,
): Promise<ApiResult<undefined>> {
  return toAdminResult(await sendApi(toAdminRequest(token, request), messages))
}

function toAdminRequest(token: string, request: AdminApiRequest): ApiRequest {
  return {
    ...request,
    headers: { ...request.headers, authorization: `Bearer ${token}` },
    cache: 'no-store',
  }
}

function toAdminResult<T, ErrorBody>(result: ApiResult<T, ErrorBody>): ApiResult<T, ErrorBody> {
  if (!result.ok && result.failure === 'http' && result.status === HttpStatus.UNAUTHORIZED) {
    return { ok: false, failure: 'unauthorized', message: UNAUTHORIZED_MESSAGE }
  }
  return result
}
