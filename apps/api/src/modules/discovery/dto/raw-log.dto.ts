import { Matches } from 'class-validator'

/** 채널 ID(UC + 22자) 또는 영상 ID(11자) */
const ENTITY_ID_PATTERN = /^(?:UC[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{11})$/
/** Mongo ObjectId 16진 표기(대소문자 무관) */
const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/

export class RawLogListQuery {
  @Matches(ENTITY_ID_PATTERN, { message: '채널 또는 영상 식별자를 하나만 입력해 주세요.' })
  entityId!: string
}

export class RawLogDetailParams {
  @Matches(OBJECT_ID_PATTERN, { message: '원본 응답 식별자는 24자리 16진수여야 합니다.' })
  id!: string
}
