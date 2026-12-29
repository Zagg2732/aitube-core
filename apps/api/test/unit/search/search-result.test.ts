import { describe, expect, it } from 'vitest'
import {
  buildExcerpt,
  filterKeywordCandidates,
  type KeywordCandidate,
  type SearchCandidate,
} from '../../../src/modules/search/domain/search-result.js'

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

describe('무관 질의 컷오프(글자 후보 커버리지)', () => {
  const keyword = [0.2, 0.3, 0.5, 0.8].map((coverage, index) => toCandidate(index + 1, coverage))

  it('벡터 후보가 있으면 글자 후보를 그대로 쓴다', () => {
    const vector: SearchCandidate[] = [toCandidate(99, 0)]
    expect(coverages(filterKeywordCandidates(keyword, vector))).toEqual([0.2, 0.3, 0.5, 0.8])
  })

  it('벡터 후보가 하나도 없으면 커버리지 0.5 이상만 남긴다', () => {
    expect(coverages(filterKeywordCandidates(keyword, []))).toEqual([0.5, 0.8])
  })

  it('글자만 모드(embedder 실패)는 커버리지 0.3 이상만 남긴다', () => {
    expect(coverages(filterKeywordCandidates(keyword, null))).toEqual([0.3, 0.5, 0.8])
  })
})

function coverages(list: readonly KeywordCandidate[]): number[] {
  return list.map(({ coverage }) => coverage)
}

function toCandidate(chunkId: number, coverage: number): KeywordCandidate {
  return {
    chunkId,
    videoId: 'Synth_vid-1',
    kind: 'transcript',
    chunkIndex: chunkId,
    startMs: 0,
    text: '합성 글',
    coverage,
  }
}
