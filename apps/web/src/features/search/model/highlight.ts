// 검색 결과의 검색어 강조. 검색어 낱말(조사를 뗀 형태 포함)이 글에 그대로 있는 곳만 강조하고, 의미로만 찾은 구간은 일치가 없어 그대로 둔다.

/** 글 조각. highlighted면 검색어 낱말과 글자로 일치한 부분이다. start는 원래 글에서 조각이 시작하는 위치(렌더 키) */
export interface HighlightPart {
  text: string
  highlighted: boolean
  start: number
}

const MIN_TERM_LENGTH = 2
const WHITESPACE_PATTERN = /\s+/u
const REGEXP_SPECIAL_PATTERN = /[\\^$.*+?()[\]{}|]/g
/** 낱말 끝에서 떼어 볼 한 글자 조사. 형태소 분석 없이 흔한 것만 본다 */
const PARTICLES = new Set(['은', '는', '이', '가', '을', '를', '에', '의', '도', '로', '와', '과'])

/**
 * 검색어의 강조 낱말: 공백으로 나눈 2자(코드 포인트) 이상 낱말과, 끝 한 글자 조사를 떼고도 2자 이상인 형태.
 * 영문은 소문자로 맞춰 중복을 없애고, 긴 낱말이 먼저다(겹치면 긴 것으로 맞춘다)
 */
export function toHighlightTerms(query: string): string[] {
  const terms = new Set<string>()
  for (const word of query.toLowerCase().split(WHITESPACE_PATTERN)) {
    const chars = Array.from(word)
    if (chars.length < MIN_TERM_LENGTH) continue
    terms.add(word)
    if (PARTICLES.has(chars[chars.length - 1]) && chars.length - 1 >= MIN_TERM_LENGTH) {
      terms.add(chars.slice(0, -1).join(''))
    }
  }
  return [...terms].sort((a, b) => Array.from(b).length - Array.from(a).length)
}

/** 글을 강조·일반 조각으로 나눈다. 대소문자는 무시하고, 같은 자리에서는 긴 낱말이 먼저 맞아 조각이 겹치지 않는다 */
export function splitHighlight(text: string, terms: string[]): HighlightPart[] {
  if (terms.length === 0) return [{ text, highlighted: false, start: 0 }]
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'giu')
  const parts: HighlightPart[] = []
  let start = 0
  text.split(pattern).forEach((piece, index) => {
    // split에 캡처 그룹이 있으면 홀수 자리가 일치한 부분이다
    if (piece !== '') parts.push({ text: piece, highlighted: index % 2 === 1, start })
    start += piece.length
  })
  return parts
}

function escapeRegExp(term: string): string {
  return term.replace(REGEXP_SPECIAL_PATTERN, '\\$&')
}
