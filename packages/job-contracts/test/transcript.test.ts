import { describe, expect, it } from 'vitest'
import {
  normalizeTranscript,
  parseTranscriptResult,
  secondsToMs,
  transcriptResultSchema,
} from '../src/index.js'
import { loadFixture } from './fixture.js'

const transcript = () => loadFixture('transcript.synthetic.json')
type Segment = { start: unknown; end: unknown; text: unknown }
const withSegments = (segments: Segment[]) => ({ ...transcript(), segments })

describe('전사 결과 계약(transcriptResultSchema)', () => {
  it('합성 전사 fixture(소수 초·길이 0·같은 start 포함)가 통과한다', () => {
    const result = transcriptResultSchema.safeParse(transcript())
    expect(result.success).toBe(true)
    expect(result.data?.segments).toHaveLength(6)
  })

  it('end가 start보다 앞서는 세그먼트(시각 역전)는 거절한다', () => {
    const result = transcriptResultSchema.safeParse(
      withSegments([{ start: 5.5, end: 5.25, text: '역전' }]),
    )
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.path).toEqual(['segments', 0, 'end'])
  })

  it('음수 시각은 거절한다', () => {
    for (const segment of [
      { start: -0.01, end: 1, text: '음수 시작' },
      { start: 0, end: -1, text: '음수 끝' },
    ]) {
      expect(transcriptResultSchema.safeParse(withSegments([segment])).success).toBe(false)
    }
  })

  it('필수 필드가 빠지면 거절한다', () => {
    for (const key of ['source', 'model', 'language', 'segments']) {
      const input = transcript()
      delete input[key]
      expect(transcriptResultSchema.safeParse(input).success, key).toBe(false)
    }
    for (const key of ['start', 'end', 'text'] as const) {
      const segment: Partial<Segment> = { start: 1, end: 2, text: '합성' }
      delete segment[key]
      expect(
        transcriptResultSchema.safeParse(withSegments([segment as Segment])).success,
        key,
      ).toBe(false)
    }
  })

  it('source가 whisper가 아니거나 시각이 숫자가 아니면 거절한다', () => {
    expect(transcriptResultSchema.safeParse({ ...transcript(), source: 'other' }).success).toBe(
      false,
    )
    for (const start of ['1.5', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        transcriptResultSchema.safeParse(withSegments([{ start, end: 2, text: '합성' }])).success,
      ).toBe(false)
    }
  })

  it('세그먼트 start가 앞 세그먼트보다 작아지면(순서 역전) 거절하고, 같은 start와 구간 겹침은 허용한다', () => {
    const reversed = transcriptResultSchema.safeParse(
      withSegments([
        { start: 3, end: 4, text: '뒤' },
        { start: 1, end: 2, text: '앞' },
      ]),
    )
    expect(reversed.success).toBe(false)
    expect(reversed.error?.issues[0]?.path).toEqual(['segments', 1, 'start'])

    const sameStartAndOverlap = transcriptResultSchema.safeParse(
      withSegments([
        { start: 1, end: 3, text: '가' },
        { start: 1, end: 1, text: '나' },
        { start: 2, end: 4, text: '다' },
      ]),
    )
    expect(sameStartAndOverlap.success).toBe(true)
  })
})

describe('전사 시각 정규화(정수 ms)', () => {
  it('소수 초를 반올림한 정수 ms로 바꾼다(반올림 경계 1.7605초 → 1761ms)', () => {
    expect(secondsToMs(1.7605)).toBe(1761)
    expect(secondsToMs(7.0049)).toBe(7005)
    expect(secondsToMs(0.0004)).toBe(0)
    expect(secondsToMs(12.875)).toBe(12875)
  })

  it('합성 fixture 전체를 정수 ms 세그먼트로 정규화한다', () => {
    const normalized = parseTranscriptResult(transcript())
    expect(normalized.segments.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
      [0, 1761],
      [1761, 4200],
      [4200, 4200],
      [4200, 7005],
      [7005, 9000],
      [9310, 12875],
    ])
    expect(normalized).toMatchObject({ source: 'whisper', model: 'large-v3', language: 'ko' })
    expect(normalized.segments[0]?.text).toBe('합성 강의를 시작하겠습니다')
  })

  it('정규화 결과에 소수 초 필드(start·end)를 남기지 않는다', () => {
    const [segment] = normalizeTranscript(transcriptResultSchema.parse(transcript())).segments
    expect(Object.keys(segment ?? {}).sort()).toEqual(['endMs', 'startMs', 'text'])
  })

  it('형식이 틀린 입력은 정규화 전에 예외로 거절한다', () => {
    expect(() =>
      parseTranscriptResult(withSegments([{ start: 2, end: 1, text: '역전' }])),
    ).toThrow()
  })
})
