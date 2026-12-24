import type { AdminJobFilter, AdminJobPageSize, AdminJobSort } from '@aitube/contracts'
import { Type } from 'class-transformer'
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator'
import {
  ADMIN_JOB_FILTERS,
  ADMIN_JOB_MAX_PAGE,
  ADMIN_JOB_PAGE_SIZES,
  ADMIN_JOB_SORTS,
  DEFAULT_ADMIN_JOB_PAGE_SIZE,
} from '../domain/admin-job-list.js'

const PAGE_MESSAGE = `page는 1~${ADMIN_JOB_MAX_PAGE} 사이의 정수여야 합니다.`

/**
 * 관리자 잡 목록 쿼리. 없으면 전체·최종 처리 시각순·50편·1쪽이다. 잘못된 값은 400(관리자 웹이 기본값으로 정규화해서 보낸다).
 * 숫자는 쿼리 문자열을 숫자로 바꾼 뒤 검사한다
 */
export class AdminJobListQuery {
  @IsOptional()
  @IsIn(ADMIN_JOB_FILTERS, { message: 'status는 all·active·failed 중 하나여야 합니다.' })
  status: AdminJobFilter = 'all'

  @IsOptional()
  @IsIn(ADMIN_JOB_SORTS, { message: 'sort는 processed·uploaded·views·likes 중 하나여야 합니다.' })
  sort: AdminJobSort = 'processed'

  @IsOptional()
  @Type(() => Number)
  @IsIn(ADMIN_JOB_PAGE_SIZES, { message: 'size는 10·30·50·100 중 하나여야 합니다.' })
  size: AdminJobPageSize = DEFAULT_ADMIN_JOB_PAGE_SIZE

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: PAGE_MESSAGE })
  @Min(1, { message: PAGE_MESSAGE })
  @Max(ADMIN_JOB_MAX_PAGE, { message: PAGE_MESSAGE })
  page = 1
}
