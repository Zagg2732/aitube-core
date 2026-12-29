// 낱말 집합 ↔ Postgres 텍스트 검색 리터럴. 낱말은 domain/search-terms.ts가 만든 한글·영숫자뿐이라 작은따옴표가 없다.
import { buildIndexTerms } from '../domain/search-terms.js'

/** 청크 글 → chunk_terms.terms 값(위치 없는 tsvector 리터럴 `'ab' 'bc'`) */
export function toChunkTermsValue(text: string): string {
  return buildIndexTerms(text).map(quoteLexeme).join(' ')
}

/** 질의 낱말 하나(그 2-gram 모두)의 tsquery 리터럴(`'ab' & 'bc'`) */
export function toTsqueryLiteral(lexemes: readonly string[]): string {
  return lexemes.map(quoteLexeme).join(' & ')
}

function quoteLexeme(lexeme: string): string {
  return `'${lexeme}'`
}
