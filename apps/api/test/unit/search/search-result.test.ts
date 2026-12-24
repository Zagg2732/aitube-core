import { describe, expect, it } from 'vitest'
import { buildExcerpt } from '../../../src/modules/search/domain/search-result.js'

const LEAD = '가'.repeat(200)
const TAIL = '나'.repeat(200)
const TEXT = `${LEAD} 김치찌개에 돼지고기를 넣는다 ${TAIL}`
const MATCH_EXCERPT_PATTERN = /^….*김치찌개에.*…$/

describe('검색 구간 발췌', () => {
  it('글자 일치 구간은 질의 단어(끝 글자를 뗀 형태 포함)가 나오는 곳 주변 약 150자를 양쪽 …과 함께 보인다', () => {
    const excerpt = buildExcerpt(TEXT, '김치찌개는 어떻게', true)
    expect(excerpt).toMatch(MATCH_EXCERPT_PATTERN)
    expect(excerpt.length).toBe(150 + 2)
  })

  it('벡터로만 찾은 구간은 청크 앞부분이다', () => {
    expect(buildExcerpt(TEXT, '김치찌개', false)).toBe(`${TEXT.slice(0, 150)}…`)
  })
})
