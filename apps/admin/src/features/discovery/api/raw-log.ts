import 'server-only'
import type { RawLogDetail, RawLogListResponse } from '@aitube/contracts'
import type { ApiMessages, ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi } from '../../../lib/admin-api-client'
import { INVALID_RAW_LOG_ID_MESSAGE } from '../model/raw-log-id'

const RAW_LOG_LIST_PATH = '/admin/discovery/raw'
const INVALID_LIST_MESSAGE = '올바른 채널 또는 영상 식별자를 입력해 주세요.'

/** GET /admin/discovery/raw?entityId= */
export function fetchRawLogList(
  token: string,
  entityId: string,
): Promise<ApiResult<RawLogListResponse>> {
  const query = new URLSearchParams({ entityId })
  return requestAdminApi(
    token,
    { path: `${RAW_LOG_LIST_PATH}?${query}` },
    createRawLogMessages(INVALID_LIST_MESSAGE),
  )
}

/** GET /admin/discovery/raw/:id. id는 호출 측이 parseRawLogId로 확인한 값이다 */
export function fetchRawLogDetail(token: string, id: string): Promise<ApiResult<RawLogDetail>> {
  return requestAdminApi(
    token,
    { path: `${RAW_LOG_LIST_PATH}/${id}` },
    createRawLogMessages(INVALID_RAW_LOG_ID_MESSAGE),
  )
}

function createRawLogMessages(badRequestMessage: string): ApiMessages {
  return {
    byStatus: {
      [HttpStatus.BAD_REQUEST]: badRequestMessage,
      [HttpStatus.NOT_FOUND]: '보관 중인 원본 응답을 찾을 수 없습니다.',
      [HttpStatus.SERVICE_UNAVAILABLE]: '원본 응답 저장소에 연결할 수 없습니다.',
    },
    unreachable: '원본 응답 API에 연결할 수 없습니다.',
  }
}
