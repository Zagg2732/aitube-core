import 'server-only'
import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { requestAdminApi } from '../../../lib/admin-api-client'
import type { ApiResult } from '../../../lib/public-api-client'

export type DiscoveryPreviewResult = ApiResult<DiscoveryPreviewResponse>

/** GET /admin/discovery/preview */
export function fetchDiscoveryPreview(token: string): Promise<DiscoveryPreviewResult> {
  return requestAdminApi(token, { path: '/admin/discovery/preview' })
}
