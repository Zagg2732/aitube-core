import 'server-only'
import type { SearchResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestApi } from '@/lib/api-client'

const SEARCH_API_PATH = '/search'
/** api 요청 속도 제한의 키. 없으면 api는 소켓 IP(web 컨테이너)로 센다 */
const CLIENT_IP_HEADER = 'x-aitube-client-ip'
const LOAD_FAILED_MESSAGE = '검색 결과를 불러오지 못했습니다. 잠시 뒤 다시 시도하세요.'
const RATE_LIMITED_MESSAGE = '검색 요청이 많습니다. 잠시 후 다시 검색하세요.'
const BUSY_MESSAGE = '검색 요청이 몰리고 있습니다. 잠시 후 다시 검색하세요.'

/** 공개 검색. 결과는 질의마다 달라 캐시하지 않는다(no-store). 429는 요청 속도 제한, 503은 api 동시 실행 한도 초과다 */
export function fetchSearchResults(
  query: string,
  clientIp: string | null,
): Promise<ApiResult<SearchResponse>> {
  return requestApi(
    {
      path: `${SEARCH_API_PATH}?${new URLSearchParams({ q: query })}`,
      cache: 'no-store',
      headers: clientIp === null ? undefined : { [CLIENT_IP_HEADER]: clientIp },
    },
    {
      byStatus: {
        [HttpStatus.TOO_MANY_REQUESTS]: RATE_LIMITED_MESSAGE,
        [HttpStatus.SERVICE_UNAVAILABLE]: BUSY_MESSAGE,
      },
      unreachable: LOAD_FAILED_MESSAGE,
      otherStatus: () => LOAD_FAILED_MESSAGE,
    },
  )
}
