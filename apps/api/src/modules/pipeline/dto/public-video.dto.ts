import { VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import { IsOptional, IsString, Matches } from 'class-validator'

/** 공개 목록 쿼리. cursor는 이전 쪽의 nextCursor이고 해석은 Service가 한다(해석할 수 없으면 400) */
export class PublicVideoListQuery {
  @IsOptional()
  @IsString({ message: 'cursor는 문자열 하나여야 합니다.' })
  cursor?: string
}

/** 공개 상세 경로 */
export class PublicVideoParams {
  @Matches(VIDEO_ID_PATTERN, { message: 'videoId는 11자 [A-Za-z0-9_-]여야 합니다.' })
  videoId!: string
}
