import type { AdminJobFilter } from '@aitube/contracts'
import { IsIn, IsOptional } from 'class-validator'
import { ADMIN_JOB_FILTERS } from '../domain/job-list.js'

/** 관리자 잡 목록 쿼리. status가 없으면 전체다 */
export class JobListQuery {
  @IsOptional()
  @IsIn(ADMIN_JOB_FILTERS, { message: 'status는 all·active·failed 중 하나여야 합니다.' })
  status: AdminJobFilter = 'all'
}
