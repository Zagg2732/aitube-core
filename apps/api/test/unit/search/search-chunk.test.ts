// 검색 청킹 규칙(domain/search-chunk.ts). 토큰 수는 가짜 셈(접두사·특수 토큰 4 + 공백으로 나눈 단어 수)으로 정해 둔다.
import { describe, expect, it } from 'vitest'
import {
  buildTranscriptChunks,
  type CountPassageTokens,
  PASSAGE_MAX_TOKENS,
  type SearchChunkDraft,
  TARGET_MAX_TOKENS,
  type TranscriptSegment,
} from '../../../src/modules/search/domain/search-chunk.js'

const OVERHEAD_TOKENS = 4

const countTokens: CountPassageTokens = async (texts) => texts.map(countWords)

function countWords(text: string): number {
  return OVERHEAD_TOKENS + text.split(' ').filter((word) => word !== '').length
}

/** index번째 세그먼트: words개 단어, 10초 간격 */
function segment(index: number, words: number): TranscriptSegment {
  const text = Array.from({ length: words }, (_, word) => `s${index}w${word}`).join(' ')
  return { startMs: index * 10_000, endMs: index * 10_000 + 9_000, text }
}

function chunkTexts(chunks: SearchChunkDraft[]): string[][] {
  return chunks.map((chunk) => chunk.text.split(' '))
}

describe('전사 청킹', () => {
  it('같은 세그먼트는 언제나 같은 청크가 된다', async () => {
    const segments = Array.from({ length: 40 }, (_, index) => segment(index, 30 + (index % 7) * 9))

    const first = await buildTranscriptChunks(segments, countTokens)
    const second = await buildTranscriptChunks(segments, countTokens)

    expect(second).toEqual(first)
  })

  it('목표 상한 안에서 최대로 채우고, 다음 청크는 앞 청크의 마지막 세그먼트부터 시작하며 원본 시각을 그대로 쓴다', async () => {
    // 세그먼트 54토큰(단어 50): 6개 묶음 304토큰, 7개는 354토큰이라 6개에서 끊는다
    const segments = Array.from({ length: 16 }, (_, index) => segment(index, 50))

    const chunks = await buildTranscriptChunks(segments, countTokens)

    expect(chunks.map(({ chunkIndex, startMs, endMs }) => [chunkIndex, startMs, endMs])).toEqual([
      [0, segments[0].startMs, segments[5].endMs],
      [1, segments[5].startMs, segments[10].endMs],
      [2, segments[10].startMs, segments[15].endMs],
    ])
    for (const chunk of chunks.slice(0, -1)) {
      expect(countWords(chunk.text)).toBeGreaterThanOrEqual(200)
      expect(countWords(chunk.text)).toBeLessThanOrEqual(TARGET_MAX_TOKENS)
    }
    expect(chunks[1].text.startsWith(segments[5].text)).toBe(true)
    expect(chunks.every((chunk) => chunk.kind === 'transcript')).toBe(true)
  })

  it('혼자 문서 토큰 한도를 넘는 세그먼트는 문자 기준으로 나누고, 조각은 원본 시각을 갖고 내용을 잃지 않는다', async () => {
    const long = segment(1, 1_000)
    const segments = [segment(0, 20), long, segment(2, 20)]

    const chunks = await buildTranscriptChunks(segments, countTokens)

    expect(chunks.every((chunk) => countWords(chunk.text) <= PASSAGE_MAX_TOKENS)).toBe(true)
    // 긴 세그먼트 조각만으로 된 청크(1004토큰이라 2개 이상)는 그 세그먼트의 시각을 그대로 갖는다
    const longOnly = chunkTexts(chunks)
      .map((words, index) => ({ words, chunk: chunks[index] }))
      .filter(({ words }) => words.every((word) => word.startsWith('s1w')))
    expect(longOnly.length).toBeGreaterThanOrEqual(2)
    for (const { chunk } of longOnly) {
      expect([chunk.startMs, chunk.endMs]).toEqual([long.startMs, long.endMs])
    }
    const chunkWords = new Set(chunkTexts(chunks).flat())
    const sourceWords = segments.flatMap(({ text }) => text.split(' '))
    expect(sourceWords.every((word) => chunkWords.has(word))).toBe(true)
  })
})
