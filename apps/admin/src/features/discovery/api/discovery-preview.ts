import 'server-only'
import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { requestAdminApi } from '../../../lib/admin-api-client'

export type DiscoveryPreviewResult = ApiResult<DiscoveryPreviewResponse>

/** GET /admin/discovery/preview */
export function fetchDiscoveryPreview(token: string): Promise<DiscoveryPreviewResult> {
  return requestAdminApi(token, { path: '/admin/discovery/preview' })
}
