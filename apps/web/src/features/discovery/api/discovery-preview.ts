import type { DiscoveryPreviewResponse } from '@aitube/contracts'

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

const UNAUTHORIZED = {
  ok: false,
  message: '관리자 로그인이 필요합니다.',
  unauthorized: true,
} as const

/** 서버 측에서 API의 GET /admin/discovery/preview를 관리자 세션으로 캐시 없이 조회한다. 예외를 던지지 않는다. */
export async function fetchDiscoveryPreview(
  options: FetchDiscoveryPreviewOptions = {},
): Promise<DiscoveryPreviewResult> {
  if (!options.token) return UNAUTHORIZED
  // health의 resolveApiBaseUrl과 같은 규칙(feature 간 import 금지라 한 줄로 둔다)
  const baseUrl = options.baseUrl ?? (process.env.API_BASE_URL?.trim() || 'http://127.0.0.1:3001')
  const fetchImpl = options.fetchImpl ?? fetch

  try {
    const response = await fetchImpl(new URL('/admin/discovery/preview', baseUrl), {
      headers: { authorization: `Bearer ${options.token}` },
      cache: 'no-store',
    })
    if (response.status === 401) return UNAUTHORIZED
    if (!response.ok) {
      return { ok: false, message: `API가 오류 상태코드(${response.status})를 반환했습니다.` }
    }
    return { ok: true, data: (await response.json()) as DiscoveryPreviewResponse }
  } catch {
    return { ok: false, message: 'API에 연결할 수 없습니다.' }
  }
}
