// 글자 검색 낱말 규칙(순수): 색인(청크 글 → 2-gram 낱말 집합)과 질의(질의 → 낱말별 2-gram 묶음)가 같은 규칙을 쓴다.
// 위치를 두지 않는다(낱말 하나 = 그 2-gram들의 AND). 근거는 docs/standards/backend-structure.md §7.3.

/** 질의 낱말 하나: 그 2-gram들이 모두 있는 청크가 일치한다. 붙임 항은 점수·후보에는 쓰고 커버리지 분모에는 넣지 않는다 */
export interface QueryTerm {
  lexemes: string[]
  isPair: boolean
}

type CharKind = 'hangul' | 'alnum' | 'space' | 'other'
type Separator = 'none' | 'space' | 'other'

/** 같은 종류가 구분자 없이 이어진 글자열. separator는 앞 글자열과의 사이 */
interface TextRun {
  kind: 'hangul' | 'alnum'
  text: string
  separator: Separator
}

const HANGUL_PATTERN = /[가-힣]/
const ALNUM_PATTERN = /[a-z0-9]/
const SPACE_PATTERN = /\s/
const WHITESPACE_SPLIT_PATTERN = /\s+/
const NON_WORD_SPLIT_PATTERN = /[^가-힣a-z0-9]+/
const NON_WORD_PATTERN = /[^가-힣a-z0-9]/
const EDGE_NON_WORD_PATTERN = /^[^가-힣a-z0-9]+|[^가-힣a-z0-9]+$/g
/** 끝 조사(긴 것부터 본다). 떼고 남는 길이가 MIN_TERM_LENGTH 이상일 때만 뗀다 */
const LONG_PARTICLES = [
  '으로는',
  '에서',
  '으로',
  '에게',
  '까지',
  '부터',
  '처럼',
  '보다',
  '이랑',
  '한테',
  '이나',
  '라고',
  '하고',
  '에는',
  '에도',
  '로는',
]
const SHORT_PARTICLES = [
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '의',
  '에',
  '도',
  '로',
  '와',
  '과',
  '랑',
  '나',
  '만',
  '요',
  '야',
]
/** 이보다 짧은 질의 낱말은 버린다(한 글자 한글은 흔해서 후보만 늘린다) */
const MIN_TERM_LENGTH = 2
/**
 * 이보다 긴 영숫자 연속열은 색인 낱말로 만들지 않는다(해시·base64 같은 잡음). PostgreSQL tsvector 낱말 한도 2,047바이트보다
 * 충분히 작다(영숫자는 NFKC 뒤 ASCII라 글자 수 = 바이트). 질의는 100자 상한이라 보통 걸리지 않지만, NFKC로 늘어나는 글자
 * (`㎒` → `mhz`)를 반복한 질의는 정규화 뒤 넘을 수 있다. 그 낱말은 2-gram이 없어 빈 tsquery가 되고 일치 없음(df 0)으로 처리된다
 */
const MAX_ALNUM_TERM_LENGTH = 256

/**
 * 청크 글의 낱말 집합(중복 없음). NFKC·소문자, 한글 연속열은 2-gram(한 글자 열은 그 글자), 영숫자 연속열은 낱말 하나,
 * 공백만 사이에 둔 두 한글 열 사이에는 경계 2-gram(앞 열 끝 글자 + 뒤 열 첫 글자)을 더해 띄어쓰기 차이를 흡수한다
 */
export function buildIndexTerms(text: string): string[] {
  const terms = new Set<string>()
  let previous: TextRun | null = null
  for (const run of splitRuns(text)) {
    if (previous?.kind === 'hangul' && run.kind === 'hangul' && run.separator === 'space') {
      terms.add(`${previous.text.at(-1)}${run.text[0]}`)
    }
    for (const lexeme of toRunLexemes(run)) terms.add(lexeme)
    previous = run
  }
  return [...terms]
}

/**
 * 질의 낱말. 공백·문장부호로 나누고 끝 조사를 떼고 두 글자 미만은 버린다. 공백으로 이웃한 두 조각은 붙임 항을 하나 더한다
 * (띄어 쓴 질의 `챗 GPT`·`클로드 코드로`가 붙여 쓴 자막과도 맞게). 같은 낱말은 한 번만 둔다
 */
export function buildQueryTerms(query: string): QueryTerm[] {
  const normalized = query.normalize('NFKC').toLowerCase()
  const seen = new Set<string>()
  const terms: QueryTerm[] = []
  for (const piece of normalized.split(NON_WORD_SPLIT_PATTERN)) {
    const term = stripParticle(piece)
    if (term.length < MIN_TERM_LENGTH || seen.has(term)) continue
    seen.add(term)
    terms.push({ lexemes: buildIndexTerms(term), isPair: false })
  }
  const pieces = normalized
    .split(WHITESPACE_SPLIT_PATTERN)
    .map((piece) => piece.replace(EDGE_NON_WORD_PATTERN, ''))
    .filter((piece) => piece.length > 0)
  for (const [index, piece] of pieces.slice(0, -1).entries()) {
    const next = pieces[index + 1]
    if (NON_WORD_PATTERN.test(piece) || NON_WORD_PATTERN.test(next)) continue
    const term = `${piece}${stripParticle(next)}`
    if (seen.has(term)) continue
    seen.add(term)
    terms.push({ lexemes: buildIndexTerms(term), isPair: true })
  }
  return terms
}

function splitRuns(text: string): TextRun[] {
  const runs: TextRun[] = []
  let separator: Separator = 'none'
  let isRunOpen = false
  for (const char of text.normalize('NFKC').toLowerCase()) {
    const kind = classifyChar(char)
    if (kind === 'space' || kind === 'other') {
      isRunOpen = false
      separator = mergeSeparator(separator, kind)
      continue
    }
    const last = runs.at(-1)
    if (isRunOpen && last?.kind === kind) {
      last.text += char
      continue
    }
    runs.push({ kind, text: char, separator: runs.length === 0 ? 'none' : separator })
    isRunOpen = true
    separator = 'none'
  }
  return runs
}

/** 공백과 문장부호가 섞이면 문장부호로 본다 */
function mergeSeparator(separator: Separator, kind: 'space' | 'other'): Separator {
  return kind === 'other' || separator === 'other' ? 'other' : 'space'
}

function classifyChar(char: string): CharKind {
  if (HANGUL_PATTERN.test(char)) return 'hangul'
  if (ALNUM_PATTERN.test(char)) return 'alnum'
  if (SPACE_PATTERN.test(char)) return 'space'
  return 'other'
}

function toRunLexemes({ kind, text }: TextRun): string[] {
  if (kind === 'alnum') return text.length > MAX_ALNUM_TERM_LENGTH ? [] : [text]
  if (text.length === 1) return [text]
  const lexemes: string[] = []
  for (let index = 0; index + 1 < text.length; index += 1) {
    lexemes.push(text.slice(index, index + 2))
  }
  return lexemes
}

function stripParticle(term: string): string {
  if (!HANGUL_PATTERN.test(term.at(-1) ?? '')) return term
  const particle =
    LONG_PARTICLES.find((candidate) => canStrip(term, candidate)) ??
    SHORT_PARTICLES.find((candidate) => canStrip(term, candidate))
  return particle === undefined ? term : term.slice(0, -particle.length)
}

function canStrip(term: string, particle: string): boolean {
  return term.endsWith(particle) && term.length - particle.length >= MIN_TERM_LENGTH
}
