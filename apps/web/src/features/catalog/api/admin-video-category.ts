import 'server-only'
import type {
  AdminVideoCategoryListResponse,
  AdminVideoCategoryResponse,
  UpdateAdminVideoCategoryRequest,
} from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { requestAdminApi } from '@/lib/admin-api-client'
import { type CategoryListQuery, toCategoryListQuery } from '../model/video-category'

const CATEGORY_API_PATH = '/admin/catalog/categories'

export function fetchVideoCategories(
  token: string,
  query: CategoryListQuery,
): Promise<ApiResult<AdminVideoCategoryListResponse>> {
  return requestAdminApi(token, { path: `${CATEGORY_API_PATH}${toCategoryListQuery(query)}` })
}

export function saveVideoCategory(
  token: string,
  videoId: string,
  request: UpdateAdminVideoCategoryRequest,
): Promise<ApiResult<AdminVideoCategoryResponse>> {
  return requestAdminApi(
    token,
    { path: `${CATEGORY_API_PATH}/${encodeURIComponent(videoId)}`, method: 'PUT', body: request },
    { byStatus: { [HttpStatus.NOT_FOUND]: '영상 요약을 찾을 수 없습니다.' } },
  )
}
