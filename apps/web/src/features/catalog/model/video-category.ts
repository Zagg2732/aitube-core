import type { AdminCategoryFilter, UpdateAdminVideoCategoryRequest } from '@aitube/contracts'

export type VideoCategory = UpdateAdminVideoCategoryRequest['category']

export interface CategoryListQuery {
  category?: AdminCategoryFilter
  cursor?: string
}

interface CategorySearchParams {
  category?: string | string[]
  cursor?: string | string[]
}

export const CATEGORIES_PATH = '/admin/categories'

export const CATEGORY_LABELS: Record<VideoCategory, string> = {
  DEV: 'AI 개발',
  NEWS: 'AI 소식',
  WORK: '업무 활용',
  CREATE: '콘텐츠 제작',
  TALK: '인사이트',
  ETC: '기타',
  UNCLASSIFIED: '미분류',
}

export const NO_CATEGORY_LABEL = '분류 없음'

export function parseVideoCategory(value: unknown): VideoCategory | undefined {
  return typeof value === 'string' && Object.hasOwn(CATEGORY_LABELS, value)
    ? (value as VideoCategory)
    : undefined
}

export function parseCategoryListQuery({
  category,
  cursor,
}: CategorySearchParams): CategoryListQuery {
  return {
    category: category === 'none' ? category : parseVideoCategory(category),
    cursor: typeof cursor === 'string' ? cursor : undefined,
  }
}

export function toCategoryListQuery({ category, cursor }: CategoryListQuery): string {
  const params = new URLSearchParams()
  if (category !== undefined) params.set('category', category)
  if (cursor !== undefined) params.set('cursor', cursor)
  return params.size === 0 ? '' : `?${params}`
}

export function toCategoryListHref(query: CategoryListQuery): string {
  return `${CATEGORIES_PATH}${toCategoryListQuery(query)}`
}
