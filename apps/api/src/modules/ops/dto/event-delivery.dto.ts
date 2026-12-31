import { Type } from 'class-transformer'
import { IsInt, IsString, Matches, Max, Min, ValidateIf } from 'class-validator'
import { DELIVERY_LEASE_TOKEN_PATTERN, MAX_CLAIM_LIMIT } from '../domain/event-delivery.js'

/**
 * claim 본문. limit을 생략할 때만 기본값(domain DEFAULT_CLAIM_LIMIT)이고 명시적 null은 400이다.
 * 알 수 없는 필드는 전역 검증 파이프가 400으로 거절한다
 */
export class ClaimEventsBody {
  @ValidateIf((_body: unknown, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_CLAIM_LIMIT)
  limit?: number
}

/** ack 경로: 이벤트 id(경로 문자열은 숫자로 바꾼 뒤 검사한다) */
export class OpsEventParams {
  @Type(() => Number)
  @IsInt({ message: 'id는 1 이상의 정수여야 합니다.' })
  @Min(1, { message: 'id는 1 이상의 정수여야 합니다.' })
  @Max(Number.MAX_SAFE_INTEGER, { message: 'id는 1 이상의 정수여야 합니다.' })
  id!: number
}

/** ack 본문: claim에서 받은 임대 토큰 */
export class AckEventBody {
  @IsString()
  @Matches(DELIVERY_LEASE_TOKEN_PATTERN, { message: 'leaseToken 형식이 아닙니다.' })
  leaseToken!: string
}
