// 전사 반복 판정 규칙: whisper가 같은 문장·어구를 끝까지 되풀이한 전사를 찾아 complete가 요약 잡을 만들지 않게 한다.
import type { TranscriptRepetition } from '@aitube/contracts'

/** 판정에 쓰는 전사 구간: 정규화 전사(@aitube/job-contracts NormalizedTranscript)의 segments 한 개, 시각은 정수 ms */
export interface TranscriptSegment {
  startMs: number
  endMs: number
  text: string
}

/** 규칙 A의 진행 중 연속: 정규화 텍스트와 첫·마지막 구간 */
interface SegmentRun {
  text: string
  first: TranscriptSegment
  last: TranscriptSegment
  firstIndex: number
  repeats: number
}

/** 정규화 텍스트가 같은 구간이 이만큼 이어지면 반복(규칙 A), 한 구간 안 같은 어구가 이만큼 이어지면 반복(규칙 B) */
export const TRANSCRIPT_REPETITION_THRESHOLDS = {
  consecutiveSegments: 5,
  phraseRepeats: 8,
} as const

/** 비교에서 지우는 문자: 공백과 문장부호 */
const IGNORED_CHARACTERS = /[\s\p{P}]/gu
const WHITESPACE = /\s+/u
const MS_PER_SECOND = 1000

/**
 * 처음 감지된 반복 구간(구간 위치가 앞선 쪽). 반복이 없으면 null.
 * 비교는 공백·문장부호를 지우고 대소문자를 무시한 텍스트로 하고, 정규화하면 빈 구간은 비교에서 뺀다(사이에 있어도 연속을 끊지 않는다).
 */
export function findTranscriptRepetition(
  segments: readonly TranscriptSegment[],
): TranscriptRepetition | null {
  const sameSegments = findRepeatedSegments(segments)
  const repeatedPhrase = findRepeatedPhrase(segments)
  if (sameSegments === null) return repeatedPhrase
  if (repeatedPhrase === null) return sameSegments
  return repeatedPhrase.firstSegmentIndex < sameSegments.firstSegmentIndex
    ? repeatedPhrase
    : sameSegments
}

/** 규칙 A: 정규화 텍스트가 같은 구간이 기준 이상 이어진 첫 연속(연속 전체를 센다) */
function findRepeatedSegments(segments: readonly TranscriptSegment[]): TranscriptRepetition | null {
  const threshold = TRANSCRIPT_REPETITION_THRESHOLDS.consecutiveSegments
  let run: SegmentRun | null = null
  for (const [index, segment] of segments.entries()) {
    const text = normalizeText(segment.text)
    if (text === '') continue
    if (run !== null && text === run.text) {
      run.last = segment
      run.repeats++
      continue
    }
    if (run !== null && run.repeats >= threshold) break
    run = { text, first: segment, last: segment, firstIndex: index, repeats: 1 }
  }
  if (run === null || run.repeats < threshold) return null
  return toRepetition(run.first, run.last, run.firstIndex, run.repeats)
}

/** 규칙 B: 같은 어구가 기준 이상 이어진 첫 구간 */
function findRepeatedPhrase(segments: readonly TranscriptSegment[]): TranscriptRepetition | null {
  for (const [index, segment] of segments.entries()) {
    const repeats = findPhraseRepeats(segment.text)
    if (repeats !== null) return toRepetition(segment, segment, index, repeats)
  }
  return null
}

/**
 * 한 구간에서 같은 어구가 기준 이상 이어진 횟수(기준에 닿는 가장 짧은 어구 기준). 없으면 null.
 * 어구는 공백으로 나눈 토큰 1개 이상의 묶음이다: whisper 반복은 단어 경계째 되풀이되므로 토큰 단위로 충분하다.
 */
function findPhraseRepeats(text: string): number | null {
  const tokens = text
    .split(WHITESPACE)
    .map(normalizeText)
    .filter((token) => token !== '')
  const threshold = TRANSCRIPT_REPETITION_THRESHOLDS.phraseRepeats
  for (let length = 1; length * threshold <= tokens.length; length++) {
    const repeats = countMaxRepeats(tokens, length)
    if (repeats >= threshold) return repeats
  }
  return null
}

/** 길이 length 어구의 최대 연속 횟수: tokens[i]와 tokens[i + length]가 같은 위치가 r개 이어지면 floor(r / length) + 1번이다 */
function countMaxRepeats(tokens: readonly string[], length: number): number {
  let matched = 0
  let best = 1
  for (let index = 0; index + length < tokens.length; index++) {
    matched = tokens[index] === tokens[index + length] ? matched + 1 : 0
    best = Math.max(best, Math.floor(matched / length) + 1)
  }
  return best
}

function normalizeText(text: string): string {
  return text.replace(IGNORED_CHARACTERS, '').toLowerCase()
}

function toRepetition(
  first: TranscriptSegment,
  last: TranscriptSegment,
  firstSegmentIndex: number,
  repeats: number,
): TranscriptRepetition {
  return {
    startSec: first.startMs / MS_PER_SECOND,
    endSec: last.endMs / MS_PER_SECOND,
    firstSegmentIndex,
    repeats,
  }
}
