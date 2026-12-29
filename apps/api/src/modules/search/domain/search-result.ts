// 하이브리드 검색 순위 규칙(순수): 벡터·글자 후보를 RRF로 합쳐 영상 단위로 묶고, 영상마다 구간을 고르고 발췌를 만든다.
// 후보 조회(하한·Top-N·공개 필터)는 repository/search.repository.ts. 하한 값의 측정 근거는 docs/standards/backend-structure.md §7.3.
import type { SearchResultItem, SearchSegment } from '@aitube/contracts'

/** 후보 청크 하나(조회 순서 = 그 방식의 순위) */
export interface SearchCandidate {
  chunkId: number
  videoId: string
  kind: 'transcript' | 'meta'
  chunkIndex: number
  startMs: number | null
  text: string
}

/** 글자 후보 청크와 그 idf 커버리지(맞힌 기본 낱말 idf 합 ÷ 질의 기본 낱말 idf 합, 0~1) */
export interface KeywordCandidate extends SearchCandidate {
  coverage: number
}

/** 결과 영상의 표시 정보(수집 영상). 수집하지 않은 영상은 없다 */
export interface SearchVideoInfo {
  title: string
  channelTitle: string
  thumbnailUrl: string | null
}

interface ScoredCandidate {
  candidate: SearchCandidate
  score: number
  isKeywordMatch: boolean
}

/** 순위를 매긴 결과 영상(표시 정보는 아직 없다) */
export interface RankedSearchVideo {
  videoId: string
  segments: SearchSegment[]
  matchedMeta: boolean
}

/** RRF 상수 k: 순위 r의 점수 1/(k + r) */
export const RRF_K = 60
/** 벡터·글자 방식마다 고르는 후보 청크 수 */
export const SEARCH_CANDIDATE_LIMIT = 30
/** 결과 영상 수 상한(다음 쪽 없음) */
export const SEARCH_RESULT_LIMIT = 20
/** 벡터 후보 cosine 유사도 하한(이 값 이상만). 무관한 질문이 벡터 후보를 못 얻게 하는 실측값 */
export const VECTOR_MIN_SIMILARITY = 0.85
// 글자 후보·컷오프 값의 근거: LOAD-2 실험(M-BENCH 392청크, 정답 30·무관 20)에서 하이브리드 22/30·무관 20/20 결과 없음
/** 글자 후보를 idf 점수순으로 이만큼 고른 뒤 word_similarity로 다시 정렬한다 */
export const KEYWORD_RERANK_LIMIT = 200
/** 문서 빈도 비율이 이 값을 넘는 낱말은 후보·점수에서 뺀다(질의에서 가장 드문 기본 낱말 하나는 남긴다) */
export const KEYWORD_COMMON_TERM_RATIO = 0.2
/** 문서 빈도 비율이 이 값을 넘는 낱말(질문 기능어)은 커버리지 분자·분모에서 뺀다 */
export const KEYWORD_COVERAGE_STOP_RATIO = 0.1
/** 벡터 후보가 하나도 없을 때(주제 밖 신호) 글자 후보에 요구하는 커버리지 */
export const KEYWORD_MIN_COVERAGE_WITHOUT_VECTOR = 0.5
/** 글자만 모드(embedder 실패)에서 글자 후보에 요구하는 커버리지 */
export const KEYWORD_MIN_COVERAGE_KEYWORD_ONLY = 0.3
/** 두 번째 구간은 첫 구간과 청크 순번이 이만큼 이상 떨어져야 한다(겹치는 이웃 청크 제외) */
const SEGMENT_MIN_INDEX_GAP = 2
/** 발췌 길이(글자)와, 일치 위치 앞에 두는 글자 수 */
const EXCERPT_LENGTH = 150
const EXCERPT_LEAD = 40
const ELLIPSIS = '…'
/** 질의 단어를 찾을 때 마지막 글자(한국어 조사 등)를 떼어 다시 찾는 최소 단어 길이 */
const STEM_MIN_LENGTH = 3
const WHITESPACE_PATTERN = /\s+/

/**
 * RRF로 합친 결과. 청크 점수 = 두 방식 순위의 1/(RRF_K + 순위) 합, 영상 점수 = 그 영상 최고 청크 점수(합산 아님).
 * 구간은 전사 청크만(같은 영상에 전사 구간이 있으면 meta보다 먼저 보인다): 첫 구간은 최고 점수, 두 번째는 첫 구간과 이웃하지 않는
 * 다음 점수 청크. meta만 일치한 영상은 구간 없이 matchedMeta로 보인다
 */
export function rankSearchResults(
  query: string,
  vectorCandidates: readonly SearchCandidate[],
  keywordCandidates: readonly SearchCandidate[],
): RankedSearchVideo[] {
  const scored = new Map<number, ScoredCandidate>()
  addRrfScores(scored, vectorCandidates, false)
  addRrfScores(scored, keywordCandidates, true)

  const byVideo = new Map<string, ScoredCandidate[]>()
  const ordered = [...scored.values()].sort(
    (a, b) => b.score - a.score || a.candidate.chunkId - b.candidate.chunkId,
  )
  for (const entry of ordered) {
    const list = byVideo.get(entry.candidate.videoId) ?? []
    list.push(entry)
    byVideo.set(entry.candidate.videoId, list)
  }
  return [...byVideo.entries()]
    .sort(([aId, a], [bId, b]) => b[0].score - a[0].score || aId.localeCompare(bId))
    .slice(0, SEARCH_RESULT_LIMIT)
    .map(([videoId, entries]) => ({
      videoId,
      segments: pickSegments(entries).map((entry) => toSegment(query, entry)),
      matchedMeta: entries.some(({ candidate }) => candidate.kind === 'meta'),
    }))
}

/**
 * 무관 질의 컷오프. 벡터 후보가 있으면 글자 후보를 그대로 쓰고, 하나도 없으면 커버리지가 높은 것만 남긴다.
 * vectorCandidates가 null이면 글자만 모드(embedder 실패)라 더 낮은 기준을 쓴다
 */
export function filterKeywordCandidates(
  keywordCandidates: readonly KeywordCandidate[],
  vectorCandidates: readonly SearchCandidate[] | null,
): KeywordCandidate[] {
  if (vectorCandidates !== null && vectorCandidates.length > 0) return [...keywordCandidates]
  const minCoverage =
    vectorCandidates === null
      ? KEYWORD_MIN_COVERAGE_KEYWORD_ONLY
      : KEYWORD_MIN_COVERAGE_WITHOUT_VECTOR
  return keywordCandidates.filter(({ coverage }) => coverage >= minCoverage)
}

/** 응답 항목(공개 계약 필드만 옮긴다) */
export function toSearchResultItems(
  ranked: readonly RankedSearchVideo[],
  videos: ReadonlyMap<string, SearchVideoInfo>,
): SearchResultItem[] {
  return ranked.map(({ videoId, segments, matchedMeta }) => {
    const video = videos.get(videoId)
    return {
      videoId,
      title: video?.title ?? null,
      channelTitle: video?.channelTitle ?? null,
      thumbnailUrl: video?.thumbnailUrl ?? null,
      segments,
      matchedMeta,
    }
  })
}

/**
 * 약 EXCERPT_LENGTH자 발췌. 글자 후보면 질의 단어가 처음 나오는 곳 주변(긴 단어부터, 못 찾으면 끝 글자를 뗀 형태),
 * 벡터 후보이거나 단어를 찾지 못하면 청크 앞부분. 잘린 쪽에 …을 붙인다
 */
export function buildExcerpt(text: string, query: string, isKeywordMatch: boolean): string {
  const matchAt = isKeywordMatch ? findQueryWord(text, query) : -1
  const start =
    matchAt < 0 ? 0 : Math.max(0, Math.min(matchAt - EXCERPT_LEAD, text.length - EXCERPT_LENGTH))
  const end = Math.min(text.length, start + EXCERPT_LENGTH)
  return `${start > 0 ? ELLIPSIS : ''}${text.slice(start, end)}${end < text.length ? ELLIPSIS : ''}`
}

function addRrfScores(
  scored: Map<number, ScoredCandidate>,
  candidates: readonly SearchCandidate[],
  isKeyword: boolean,
): void {
  for (const [index, candidate] of candidates.entries()) {
    const entry = scored.get(candidate.chunkId) ?? { candidate, score: 0, isKeywordMatch: false }
    entry.score += 1 / (RRF_K + index + 1)
    entry.isKeywordMatch ||= isKeyword
    scored.set(candidate.chunkId, entry)
  }
}

function pickSegments(entries: readonly ScoredCandidate[]): ScoredCandidate[] {
  const transcripts = entries.filter(({ candidate }) => candidate.kind === 'transcript')
  const [first] = transcripts
  if (first === undefined) return []
  const second = transcripts.find(
    ({ candidate }) =>
      Math.abs(candidate.chunkIndex - first.candidate.chunkIndex) >= SEGMENT_MIN_INDEX_GAP,
  )
  return second === undefined ? [first] : [first, second]
}

function toSegment(query: string, { candidate, isKeywordMatch }: ScoredCandidate): SearchSegment {
  // 구간은 전사 청크만 고르고, 전사 청크는 시각이 있다(DB CHECK chunks_kind_time_check)
  return {
    startMs: candidate.startMs as number,
    excerpt: buildExcerpt(candidate.text, query, isKeywordMatch),
  }
}

function findQueryWord(text: string, query: string): number {
  const haystack = text.toLowerCase()
  const words = query
    .toLowerCase()
    .split(WHITESPACE_PATTERN)
    .filter((word) => word.length > 1)
    .sort((a, b) => b.length - a.length)
  // 단어 그대로 먼저, 다음에 끝 글자를 뗀 형태(한국어 조사: "돼지고기를" → "돼지고기")
  const forms = words.flatMap((word) =>
    word.length >= STEM_MIN_LENGTH ? [word, word.slice(0, -1)] : [word],
  )
  for (const form of forms) {
    const index = haystack.indexOf(form)
    if (index >= 0) return index
  }
  return -1
}
