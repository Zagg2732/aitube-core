import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { resolveApiBaseUrl } from '../../../lib/api-base-url'
import { HttpStatus } from '../../../lib/http-status'

export type DiscoveryPreviewResult =
  | { ok: true; data: DiscoveryPreviewResponse }
  /** unauthorized: 세션이 없거나 API가 401(호출 측이 로그인으로 보낸다) */
  | { ok: false; message: string; unauthorized?: true }

interface FetchDiscoveryPreviewOptions {
  /** 관리자 세션 토큰(app이 쿠키에서 읽어 넘긴다). 없으면 요청하지 않는다 */
  token?: string
  baseUrl?: string
  fetchImpl?: typeof fetch
}

const UNAUTHORIZED_RESULT = {
  ok: false,
  message: '관리자 로그인이 필요합니다.',
  unauthorized: true,
} as const

/** 서버 측에서 API의 GET /admin/discovery/preview를 관리자 세션으로 캐시 없이 조회한다. 예외를 던지지 않는다. */
export async function fetchDiscoveryPreview(
  options: FetchDiscoveryPreviewOptions = {},
): Promise<DiscoveryPreviewResult> {
  if (!options.token) return UNAUTHORIZED_RESULT
  const baseUrl = options.baseUrl ?? resolveApiBaseUrl()
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(new URL('/admin/discovery/preview', baseUrl), {
      headers: { authorization: `Bearer ${options.token}` },
      cache: 'no-store',
    })
    if (response.status === HttpStatus.UNAUTHORIZED) return UNAUTHORIZED_RESULT
    if (!response.ok) {
      return { ok: false, message: `API가 오류 상태코드(${response.status})를 반환했습니다.` }
    }
    return { ok: true, data: (await response.json()) as DiscoveryPreviewResponse }
  } catch {
    return { ok: false, message: 'API에 연결할 수 없습니다.' }
  }
}
