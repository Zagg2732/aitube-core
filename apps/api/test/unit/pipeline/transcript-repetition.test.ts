// 전사 반복 판정 규칙(domain/transcript-repetition.ts). complete 연결은 pipeline-completion.service.test.ts, 저장은 test/db/pipeline-complete.db.test.ts.
import { describe, expect, it } from 'vitest'
import {
  findTranscriptRepetition,
  type TranscriptSegment,
} from '../../../src/modules/pipeline/domain/transcript-repetition.js'

describe('전사 반복 판정(findTranscriptRepetition)', () => {
  it('후렴처럼 같은 구간이 4개까지 이어지거나 한 구간 안 어구가 7회까지 이어지면 반복이 아니다', () => {
    expect(
      findTranscriptRepetition(
        segments([
          '합성 도입 문장',
          '합성 후렴 한 줄',
          '합성 후렴 한 줄',
          '합성 후렴 한 줄',
          '합성 후렴 한 줄',
          '합성 마무리 문장',
          repeat('합성', 7),
          repeat('합성 어구', 7),
        ]),
      ),
    ).toBeNull()
  })

  it('정규화 텍스트가 같은 구간이 5개 이어지면 첫 구간 시작~마지막 구간 끝과 연속 개수를 준다', () => {
    expect(
      findTranscriptRepetition(
        segments(['합성 도입 문장', ...Array(5).fill('같은 합성 문장'), '합성 마무리 문장']),
      ),
    ).toEqual({ startSec: 2, endSec: 11.5, firstSegmentIndex: 1, repeats: 5 })
  })

  it('비교는 공백·문장부호·대소문자를 무시하고, 정규화해 빈 구간은 연속을 끊지 않고 세지도 않는다', () => {
    expect(
      findTranscriptRepetition(
        segments(['Same line.', 'same  line', '...', 'SAME LINE!', 'same, line', 'Same-line?']),
      ),
    ).toEqual({ startSec: 0, endSec: 11.5, firstSegmentIndex: 0, repeats: 5 })
  })

  it('한 구간 안에서 같은 어구(토큰 1개 이상)가 8회 이어지면 그 구간과 연속 횟수를 준다', () => {
    expect(findTranscriptRepetition(segments(['합성 도입', repeat('같은 어구', 8)]))).toEqual({
      startSec: 2,
      endSec: 3.5,
      firstSegmentIndex: 1,
      repeats: 8,
    })
    expect(findTranscriptRepetition(segments([`앞말 ${repeat('네,', 9)} 뒷말`]))).toMatchObject({
      repeats: 9,
    })
  })

  it('두 규칙이 모두 걸리면 구간 위치가 앞선 쪽을 준다', () => {
    const phraseFirst = segments([repeat('어구', 8), ...Array(5).fill('같은 문장')])
    const segmentsFirst = segments([...Array(5).fill('같은 문장'), repeat('어구', 8)])
    expect(findTranscriptRepetition(phraseFirst)).toMatchObject({
      firstSegmentIndex: 0,
      repeats: 8,
    })
    expect(findTranscriptRepetition(segmentsFirst)).toMatchObject({
      firstSegmentIndex: 0,
      repeats: 5,
    })
  })
})

/** 구간 i는 2i초 시작, 1.5초 길이(ms) */
function segments(texts: string[]): TranscriptSegment[] {
  return texts.map((text, index) => ({
    startMs: index * 2000,
    endMs: index * 2000 + 1500,
    text,
  }))
}

function repeat(phrase: string, times: number): string {
  return Array(times).fill(phrase).join(' ')
}
