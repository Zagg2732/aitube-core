import { describe, expect, it } from 'vitest'
import { parseSummaryResult, summaryResultSchema } from '../src/index.js'
import { loadFixture } from './fixture.js'

const summary = () => loadFixture('summary.synthetic.json')

describe('요약 결과 계약(summaryResultSchema)', () => {
  it('합성 요약 fixture가 통과한다', () => {
    expect(summaryResultSchema.safeParse(summary()).success).toBe(true)
  })

  it('필수 필드가 하나라도 빠지면 거절한다', () => {
    const keys = Object.keys(summary())
    expect(keys).toHaveLength(10)
    for (const key of keys) {
      const input = summary()
      delete input[key]
      expect(summaryResultSchema.safeParse(input).success, key).toBe(false)
    }
  })

  it('중첩 객체의 필수 필드가 빠져도 거절한다', () => {
    const nested = [
      { details: [{ start: 0 }] },
      { terms: [{ term: '합성 용어' }] },
      { watchPoints: [{ audience: '합성 시청자', reason: '합성 이유' }] },
      { watchPoints: [{ audience: '합성 시청자', reason: '합성 이유', scenes: [{ start: 1 }] }] },
    ]
    for (const patch of nested) {
      expect(summaryResultSchema.safeParse({ ...summary(), ...patch }).success).toBe(false)
    }
  })

  it('잘못된 createdAt(오프셋 없음·날짜 아님·빈 값)은 거절한다', () => {
    for (const createdAt of ['2026-11-20T08:30:05', '2026-11-20 08:30:05+09:00', '어제', '', 0]) {
      expect(
        summaryResultSchema.safeParse({ ...summary(), createdAt }).success,
        String(createdAt),
      ).toBe(false)
    }
  })

  it('장면 시각은 0 이상 정수 초만 받는다', () => {
    for (const start of [-1, 1.5, '4']) {
      const details = [{ start, content: '합성 장면' }]
      expect(summaryResultSchema.safeParse({ ...summary(), details }).success, String(start)).toBe(
        false,
      )
      const watchPoints = [
        { audience: '합성 시청자', reason: '합성 이유', scenes: [{ start, description: '장면' }] },
      ]
      expect(summaryResultSchema.safeParse({ ...summary(), watchPoints }).success).toBe(false)
    }
  })

  it('attempts가 1 미만이거나 텍스트가 빈 문자열이면 거절한다', () => {
    expect(summaryResultSchema.safeParse({ ...summary(), attempts: 0 }).success).toBe(false)
    expect(summaryResultSchema.safeParse({ ...summary(), oneLine: '' }).success).toBe(false)
    expect(summaryResultSchema.safeParse({ ...summary(), keyPoints: [''] }).success).toBe(false)
  })

  it('목록 필드는 비어 있어도 통과한다', () => {
    const empty = {
      ...summary(),
      keyPoints: [],
      details: [],
      terms: [],
      watchPoints: [],
      aiTech: [],
      generalTech: [],
    }
    expect(summaryResultSchema.safeParse(empty).success).toBe(true)
  })
})

describe('요약 createdAt 정규화(UTC 정수 ms)', () => {
  it('오프셋이 있는 createdAt을 UTC epoch ms로 바꾸고 원래 문자열 필드는 남기지 않는다', () => {
    const normalized = parseSummaryResult(summary())
    expect(normalized.createdAtMs).toBe(Date.UTC(2026, 10, 19, 23, 30, 5))
    expect(normalized).not.toHaveProperty('createdAt')
    expect(normalized.details).toHaveLength(3)
  })

  it('같은 순간을 다른 오프셋·Z로 적어도 같은 ms가 된다', () => {
    const at = (createdAt: string) => parseSummaryResult({ ...summary(), createdAt }).createdAtMs
    expect(at('2026-11-20T08:30:05+09:00')).toBe(at('2026-11-19T23:30:05Z'))
    expect(at('2026-11-19T18:30:05-05:00')).toBe(at('2026-11-19T23:30:05Z'))
  })
})
