import { LEASE_TOKEN_PATTERN } from '@aitube/job-contracts'
import { IsInt, IsString, Matches, Max, Min } from 'class-validator'

/** Postgres integer 상한(세대·epoch 컬럼). 넘는 값은 DB에 닿기 전에 400으로 거절한다 */
const INT4_MAX = 2_147_483_647

/**
 * claim 본문(@aitube/job-contracts claimRequestSchema와 같은 형태). BullMQ 잡이 가리키는 세대.
 * 알 수 없는 필드는 AppModule의 전역 검증 파이프가 400으로 거절한다.
 */
export class ClaimJobBody {
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  generation!: number
}

/** heartbeat 본문(heartbeatRequestSchema와 같은 형태): claim에서 받은 세대·epoch·토큰 */
export class HeartbeatBody {
  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  generation!: number

  @IsInt()
  @Min(1)
  @Max(INT4_MAX)
  leaseEpoch!: number

  @IsString()
  @Matches(LEASE_TOKEN_PATTERN, { message: 'leaseToken 형식이 아닙니다.' })
  leaseToken!: string
}
