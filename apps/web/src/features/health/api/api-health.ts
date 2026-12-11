import 'server-only'
import { type ApiMessages, type ApiResult, requestPublicApi } from '../../../lib/public-api-client'

export interface ApiHealth {
  status: 'ok'
  bootId: string
  startedAt: string
}

export type ApiHealthResult = ApiResult<ApiHealth>

const HEALTH_TIMEOUT_MS = 2000
/** 실패 종류는 공통이고, 운영자가 다음에 할 일이 달라 원인별 안내를 따로 둔다 */
const HEALTH_MESSAGES: ApiMessages = {
  otherStatus: (status) => `API가 비정상 상태코드 ${status}를 반환했습니다.`,
  unreachable: 'API 서버에 연결할 수 없습니다.',
  timeout: `API 응답이 ${HEALTH_TIMEOUT_MS}ms 안에 오지 않았습니다.`,
  invalidBaseUrl: 'API_BASE_URL 설정이 올바른 URL이 아닙니다.',
  invalidJson: 'API 응답이 JSON 형식이 아닙니다.',
}

/** GET /health를 매 요청마다 캐시 없이 조회한다 */
export function fetchApiHealth(): Promise<ApiHealthResult> {
  return requestPublicApi(
    { path: '/health', cache: 'no-store', signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) },
    HEALTH_MESSAGES,
  )
}
