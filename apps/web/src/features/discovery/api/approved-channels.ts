import 'server-only'
import type { ApprovedChannelListResponse } from '@aitube/contracts'
import { requestAdminApi } from '../../../lib/admin-api-client'
import type { ApiResult } from '../../../lib/public-api-client'

export type ApprovedChannelListResult = ApiResult<ApprovedChannelListResponse>

/** GET /admin/discovery/channels/approved (최신 승인순) */
export function fetchApprovedChannelList(token: string): Promise<ApprovedChannelListResult> {
  return requestAdminApi(token, { path: '/admin/discovery/channels/approved' })
}
