import type { ClassificationCategory } from '@aitube/job-contracts'

export type AdminCategoryFilter = ClassificationCategory | 'none'

export type FinalVideoCategory =
  | { category: ClassificationCategory; source: 'admin' | 'model' }
  | { category: null; source: null }

export interface AdminModelClassification {
  category: ClassificationCategory
  runnerUp: ClassificationCategory | null
  reason: string
  model: string
  promptVersion: string
  /** 모델 판정 저장 시각(ISO 8601) */
  createdAt: string
}

export type AdminVideoCategory = FinalVideoCategory & {
  videoId: string
  title: string | null
  channelTitle: string | null
  modelClassification: AdminModelClassification | null
  /** 마지막 관리자 결정 시각(ISO 8601) */
  decidedAt: string | null
}

/**
 * GET /admin/catalog/categories. 요약 저장 시각 최신순(동률은 영상 ID 역순)으로 필터를 적용해 50편씩 반환한다.
 * 같은 필터와 함께 nextCursor를 cursor 쿼리로 보내 다음 쪽을 받는다. 마지막 쪽이면 null이다.
 * 400 = 해석할 수 없는 cursor·잘못된 쿼리.
 */
export interface AdminVideoCategoryListResponse {
  items: AdminVideoCategory[]
  nextCursor: string | null
}

/** PUT /admin/catalog/categories/:videoId. 요약이 없는 영상은 404다. */
export interface UpdateAdminVideoCategoryRequest {
  category: ClassificationCategory
}

export interface AdminVideoCategoryResponse {
  item: AdminVideoCategory
}
