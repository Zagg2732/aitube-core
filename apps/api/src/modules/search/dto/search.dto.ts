import { Transform } from 'class-transformer'
import { IsString, Length } from 'class-validator'

/** 질의 길이 상한(글자) */
const QUERY_MAX_LENGTH = 100

/** 공개 검색 쿼리. q는 앞뒤 공백을 지운 뒤 1~100자 */
export class SearchQuery {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'q는 문자열 하나여야 합니다.' })
  @Length(1, QUERY_MAX_LENGTH, {
    message: `q는 앞뒤 공백을 뺀 1~${QUERY_MAX_LENGTH}자여야 합니다.`,
  })
  q!: string
}
