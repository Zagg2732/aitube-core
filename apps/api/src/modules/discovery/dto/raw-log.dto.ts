import { Matches } from 'class-validator'

export class RawLogListQuery {
  @Matches(/^(?:UC[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{11})$/, {
    message: '채널 또는 영상 식별자를 하나만 입력해 주세요.',
  })
  entityId!: string
}

export class RawLogDetailParams {
  @Matches(/^[a-fA-F0-9]{24}$/, { message: '원본 응답 식별자는 24자리 16진수여야 합니다.' })
  id!: string
}
