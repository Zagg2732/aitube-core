import { describe, expect, it } from 'vitest'
import {
  buildIndexTerms,
  buildQueryTerms,
} from '../../../src/modules/search/domain/search-terms.js'

describe('글자 검색 색인 낱말', () => {
  it('한글 연속열은 2-gram, 한 글자 열은 그 글자, 영숫자 연속열은 소문자 낱말 하나다(NFKC)', () => {
    expect(buildIndexTerms('클로드 GPT４o 챗')).toEqual(['클로', '로드', 'gpt4o', '챗'])
  })

  it('공백만 사이에 둔 한글 열은 경계 2-gram을 더해, 띄어 쓴 글도 붙여 쓴 질의와 맞는다', () => {
    expect(buildIndexTerms('클로드 코드')).toEqual(['클로', '로드', '드코', '코드'])
  })

  it('문장부호가 사이에 있으면 경계 2-gram을 만들지 않는다', () => {
    expect(buildIndexTerms('클로드, 코드')).toEqual(['클로', '로드', '코드'])
  })
})

describe('글자 검색 질의 낱말', () => {
  it('끝 조사를 떼고(두 글자 조사 먼저), 남는 길이가 2 미만이면 떼지 않고, 2글자 미만 낱말은 버린다', () => {
    const baseTerms = buildQueryTerms('클로드코드에서 코드를 책은 a').filter(
      ({ isPair }) => !isPair,
    )
    expect(baseTerms.map(({ lexemes }) => lexemes)).toEqual([
      ['클로', '로드', '드코', '코드'],
      ['코드'],
      ['책은'],
    ])
  })

  it('붙여 쓴 질의(클로드코드로)가 띄어 쓴 자막(클로드 코드)과 맞는다', () => {
    const [term] = buildQueryTerms('클로드코드로')
    expect(isMatching('오늘은 클로드 코드 설정', term.lexemes)).toBe(true)
  })

  it('띄어 쓴 질의(클로드 코드로)는 붙임 항이 붙여 쓴 자막(클로드코드)과 맞고, 붙임 항은 isPair다', () => {
    const terms = buildQueryTerms('클로드 코드로')
    expect(terms.map(({ isPair }) => isPair)).toEqual([false, false, true])
    expect(isMatching('클로드코드 설정', terms[2].lexemes)).toBe(true)
  })

  it('256자를 넘는 영숫자 연속열은 낱말로 만들지 않고(tsvector 낱말 한도 2,047바이트), 나머지 낱말은 그대로 둔다', () => {
    const terms = buildIndexTerms(
      `클로드 ${'internationalization'.repeat(110)} 코드 ${'a'.repeat(256)}`,
    )

    expect(terms).toEqual(['클로', '로드', '코드', 'a'.repeat(256)])
  })

  it('문장부호로 낱말을 나누고, 문장부호가 든 조각은 붙임 항을 만들지 않는다', () => {
    expect(buildQueryTerms('node.js 설정').map(({ lexemes, isPair }) => [lexemes, isPair])).toEqual(
      [
        [['node'], false],
        [['js'], false],
        [['설정'], false],
      ],
    )
  })
})

/** 질의 낱말 하나가 청크 글에 맞는지(그 2-gram이 모두 색인 낱말에 있음) */
function isMatching(text: string, lexemes: readonly string[]): boolean {
  const indexed = new Set(buildIndexTerms(text))
  return lexemes.every((lexeme) => indexed.has(lexeme))
}
