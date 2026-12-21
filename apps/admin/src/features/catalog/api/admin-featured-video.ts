import 'server-only'
import type { AdminFeaturedVideoResponse, UpdateAdminFeaturedVideoRequest } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi, sendAdminApi } from '@/lib/admin-api-client'

const FEATURED_VIDEO_PATH = '/admin/catalog/featured'
const FEATURED_CONFLICT_MESSAGE =
  '요약이 없거나 승인 채널이 아닌 영상은 추천할 수 없습니다. (동시에 다른 지정이 반영됐다면 새로고침 후 다시 시도하세요.)'

export function fetchFeaturedVideo(token: string): Promise<ApiResult<AdminFeaturedVideoResponse>> {
  return requestAdminApi(token, { path: FEATURED_VIDEO_PATH })
}

export function saveFeaturedVideo(
  token: string,
  request: UpdateAdminFeaturedVideoRequest,
): Promise<ApiResult<AdminFeaturedVideoResponse>> {
  return requestAdminApi(
    token,
    { path: FEATURED_VIDEO_PATH, method: 'PUT', body: request },
    { byStatus: { [HttpStatus.CONFLICT]: FEATURED_CONFLICT_MESSAGE } },
  )
}

export function deleteFeaturedVideo(token: string): Promise<ApiResult<undefined>> {
  return sendAdminApi(token, { path: FEATURED_VIDEO_PATH, method: 'DELETE' })
}
