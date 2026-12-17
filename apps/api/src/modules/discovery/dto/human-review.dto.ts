import type { HumanReviewReason, HumanReviewRequest, HumanReviewStatus } from '@aitube/contracts'
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator'
import { CHANNEL_ID_PATTERN } from '../domain/channel-reference.js'
import {
  HUMAN_REVIEW_REASON_CODES,
  HUMAN_REVIEW_STATUSES,
  REASON_TEXT_MAX_LENGTH,
} from '../domain/human-review.js'

export class ChannelReviewParams {
  @Matches(CHANNEL_ID_PATTERN, { message: '채널 식별자 형식이 아닙니다.' })
  channelId!: string
}

/**
 * 관리자 판정 저장 본문. 필드 형식만 여기서 검사하고, 사유 조합·공백 검사는 domain/human-review.ts가 한다.
 * 관리자 식별자는 받지 않는다(전역 ValidationPipe가 알 수 없는 필드를 400으로 거절).
 */
export class HumanReviewBody implements HumanReviewRequest {
  @IsUUID('all', { message: 'requestKey는 UUID여야 합니다.' })
  requestKey!: string

  @IsIn(HUMAN_REVIEW_STATUSES, {
    message: '판정은 approved·on_hold·rejected·reset 중 하나여야 합니다.',
  })
  status!: HumanReviewStatus

  @IsOptional()
  @IsIn(HUMAN_REVIEW_REASON_CODES, { message: '알 수 없는 사유 코드입니다.' })
  reasonCode?: HumanReviewReason | null

  @IsOptional()
  @IsString()
  // 앞뒤 공백 포함 원문 길이. 정규화 후 길이는 이보다 짧거나 같다
  @MaxLength(REASON_TEXT_MAX_LENGTH)
  reasonText?: string | null
}
