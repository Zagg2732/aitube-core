import type { ManualChannelRequest } from '@aitube/contracts'
import { IsBoolean, IsString, MaxLength, ValidateIf } from 'class-validator'
import { CHANNEL_REFERENCE_MESSAGE } from '../domain/channel-reference.js'
import { REASON_TEXT_MAX_LENGTH } from '../domain/human-review.js'

export class ManualChannelBody implements ManualChannelRequest {
  @IsString({ message: CHANNEL_REFERENCE_MESSAGE })
  input!: string

  @ValidateIf((_body: unknown, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(REASON_TEXT_MAX_LENGTH)
  note?: string

  @ValidateIf((_body: unknown, value: unknown) => value !== undefined)
  @IsBoolean()
  confirmRejected?: boolean
}
