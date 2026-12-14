import { VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, Matches, Min } from 'class-validator'

/** 영상 결과 상세 경로 */
export class VideoResultParams {
  @Matches(VIDEO_ID_PATTERN, { message: 'videoId는 11자 [A-Za-z0-9_-]여야 합니다.' })
  videoId!: string
}

/** 영상 결과 상세 쿼리. 세대를 주지 않으면 각각 최신 세대다(쿼리 문자열은 숫자로 바꾼 뒤 검사한다) */
export class VideoResultQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'transcriptGeneration은 1 이상의 정수여야 합니다.' })
  @Min(1, { message: 'transcriptGeneration은 1 이상의 정수여야 합니다.' })
  transcriptGeneration?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'summaryGeneration은 1 이상의 정수여야 합니다.' })
  @Min(1, { message: 'summaryGeneration은 1 이상의 정수여야 합니다.' })
  summaryGeneration?: number
}
