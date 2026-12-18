import type { AdminCategoryFilter, UpdateAdminVideoCategoryRequest } from '@aitube/contracts'
import { CLASSIFICATION_CATEGORIES, VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import { IsIn, IsOptional, IsString, Matches } from 'class-validator'

const CATEGORY_FILTERS = [...CLASSIFICATION_CATEGORIES, 'none'] as const

export class AdminVideoCategoryListQuery {
  @IsOptional()
  @IsIn(CATEGORY_FILTERS)
  category?: AdminCategoryFilter

  @IsOptional()
  @IsString({ message: 'cursor는 문자열 하나여야 합니다.' })
  cursor?: string
}

export class AdminVideoCategoryParams {
  @Matches(VIDEO_ID_PATTERN, { message: 'videoId는 11자 [A-Za-z0-9_-]여야 합니다.' })
  videoId!: string
}

export class UpdateVideoCategoryDto implements UpdateAdminVideoCategoryRequest {
  @IsIn(CLASSIFICATION_CATEGORIES)
  category!: UpdateAdminVideoCategoryRequest['category']
}
