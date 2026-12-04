import type { DiscoveryPreviewResponse } from '@aitube/contracts'

export type DiscoveryPreviewResult =
  | { ok: true; data: DiscoveryPreviewResponse }
  | { ok: false; message: string }

interface FetchDiscoveryPreviewOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
}

/** 서버 측에서 API의 GET /admin/discovery/preview를 캐시 없이 조회한다. 예외를 던지지 않는다. */
export async function fetchDiscoveryPreview(
  options: FetchDiscoveryPreviewOptions = {},
): Promise<DiscoveryPreviewResult> {
  // health의 resolveApiBaseUrl과 같은 규칙(feature 간 import 금지라 한 줄로 둔다)
  const baseUrl = options.baseUrl ?? (process.env.API_BASE_URL?.trim() || 'http://127.0.0.1:3001')
  const fetchImpl = options.fetchImpl ?? fetch

  try {
    const response = await fetchImpl(new URL('/admin/discovery/preview', baseUrl), {
      cache: 'no-store',
    })
    if (!response.ok) {
      return { ok: false, message: `API가 오류 상태코드(${response.status})를 반환했습니다.` }
    }
    return { ok: true, data: (await response.json()) as DiscoveryPreviewResponse }
  } catch {
    return { ok: false, message: 'API에 연결할 수 없습니다.' }
  }
}
