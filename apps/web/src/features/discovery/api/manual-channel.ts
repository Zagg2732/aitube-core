import 'server-only'
import type {
  ManualChannelRejectedResponse,
  ManualChannelRequest,
  ManualChannelResponse,
} from '@aitube/contracts'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi } from '@/lib/admin-api-client'

export function saveManualChannel(token: string, body: ManualChannelRequest) {
  return requestAdminApi<ManualChannelResponse, ManualChannelRejectedResponse>(
    token,
    {
      path: '/admin/discovery/channels/manual',
      method: 'POST',
      body,
      jsonErrorStatus: HttpStatus.CONFLICT,
    },
    {
      byStatus: {
        [HttpStatus.BAD_REQUEST]: '핸들(@…)이나 채널 ID(UC…)로 입력해 주세요',
        [HttpStatus.NOT_FOUND]: '채널을 찾을 수 없습니다',
      },
    },
  )
}
