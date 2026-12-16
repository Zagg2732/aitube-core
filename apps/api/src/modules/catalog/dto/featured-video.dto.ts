import type { UpdateAdminFeaturedVideoRequest } from '@aitube/contracts'
import { VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import { IsString, Matches, MaxLength, ValidateIf } from 'class-validator'

const REASON_TEXT_MAX_LENGTH = 1000

export class UpdateFeaturedVideoDto implements UpdateAdminFeaturedVideoRequest {
  @Matches(VIDEO_ID_PATTERN, { message: 'videoId는 11자 [A-Za-z0-9_-]여야 합니다.' })
  videoId!: string

  @ValidateIf((_body, reasonText: unknown) => reasonText !== undefined)
  @IsString()
  @MaxLength(REASON_TEXT_MAX_LENGTH)
  reasonText?: string
}
