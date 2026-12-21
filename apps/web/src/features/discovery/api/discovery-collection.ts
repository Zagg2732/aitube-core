import 'server-only'
import type {
  ApprovedChannelCollectionsResponse,
  DiscoverySearchDefaultsResponse,
  DiscoverySearchRequest,
  DiscoverySearchResponse,
  DiscoveryUploadsResponse,
} from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi } from '@/lib/admin-api-client'
import { SEARCH_COPY } from '../model/discovery-search'

export function fetchDiscoverySearchDefaults(
  token: string,
): Promise<ApiResult<DiscoverySearchDefaultsResponse>> {
  return requestAdminApi(token, { path: '/admin/discovery/searches/defaults' })
}

export function saveDiscoverySearch(
  token: string,
  search: DiscoverySearchRequest,
): Promise<ApiResult<DiscoverySearchResponse>> {
  return requestAdminApi(
    token,
    { path: '/admin/discovery/searches', method: 'POST', body: search },
    {
      byStatus: {
        [HttpStatus.BAD_REQUEST]: SEARCH_COPY.invalid,
        [HttpStatus.CONFLICT]: SEARCH_COPY.expired,
      },
    },
  )
}

export function saveDiscoveryUploads(token: string): Promise<ApiResult<DiscoveryUploadsResponse>> {
  return requestAdminApi(token, { path: '/admin/discovery/uploads', method: 'POST' })
}

export function saveApprovedChannelCollections(
  token: string,
): Promise<ApiResult<ApprovedChannelCollectionsResponse>> {
  return requestAdminApi(token, {
    path: '/admin/discovery/channels/approved/collections',
    method: 'POST',
  })
}
