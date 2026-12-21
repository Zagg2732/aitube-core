/** Mongo ObjectId 16진 표기. 경로 세그먼트에 넣기 전에 점 세그먼트·경로 조작을 막는다 */
const RAW_LOG_ID_PATTERN = /^[a-fA-F0-9]{24}$/

export const INVALID_RAW_LOG_ID_MESSAGE = '원본 응답 식별자는 24자리 16진수여야 합니다.'

/** 쿼리 ?id= 값 → 원본 응답 id. 하나의 24자리 16진수가 아니면 null */
export function parseRawLogId(value: string | string[]): string | null {
  return typeof value === 'string' && RAW_LOG_ID_PATTERN.test(value) ? value : null
}
