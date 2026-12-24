import { describe, expect, it } from 'vitest'
import { splitHighlight, toHighlightTerms } from '../../../src/features/search/model/highlight'

function highlighted(text: string, query: string): string[] {
  return splitHighlight(text, toHighlightTerms(query))
    .filter((part) => part.highlighted)
    .map((part) => part.text)
}

describe('검색어 강조', () => {
  it('끝 조사를 뗀 형태도 강조하고, 1자 낱말은 무시한다', () => {
    expect(highlighted('클로드 코드로 작업한다', '클로드가 뭐 해')).toEqual(['클로드'])
  })

  it('영문은 대소문자를 무시하고 원래 글자 그대로 강조한다', () => {
    expect(highlighted('Rust와 RUST', 'rust')).toEqual(['Rust', 'RUST'])
  })

  it('겹치는 후보는 긴 것이 먼저 맞아 조각이 겹치지 않는다', () => {
    expect(highlighted('러스트소유권 규칙', '러스트 러스트소유권')).toEqual(['러스트소유권'])
  })

  it('정규식 특수문자 검색어도 글자 그대로 맞춘다', () => {
    expect(highlighted('c++ 와 c#', 'c++ (a|b')).toEqual(['c++'])
  })

  it('일치가 없으면 원래 글 조각 하나다', () => {
    expect(splitHighlight('빌림 규칙', toHighlightTerms('소유권'))).toEqual([
      { text: '빌림 규칙', highlighted: false, start: 0 },
    ])
  })
})
