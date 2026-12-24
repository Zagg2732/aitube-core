import { describe, expect, it } from 'vitest'
import { parseClientIp } from '../../../src/features/search/model/client-ip'
import {
  formatSegmentTime,
  parseSearchQuery,
  toSearchInputQuery,
  toSegmentHref,
} from '../../../src/features/search/model/search-page'

describe('parseSearchQuery', () => {
  it.each([
    ['없음', undefined],
    ['빈 값', ''],
    ['공백뿐', '   '],
    ['여러 개', ['a', 'b']],
  ])('%s이면 null이라 api를 부르지 않는다', (_label, q) => {
    expect(parseSearchQuery(q)).toBeNull()
  })

  it('앞뒤 공백을 지우고, 100자를 넘으면 코드 포인트로 앞 100자만 쓴다', () => {
    expect(parseSearchQuery('  러스트 소유권  ')).toBe('러스트 소유권')
    expect(parseSearchQuery(`${'가'.repeat(99)}😀끝`)).toBe(`${'가'.repeat(99)}😀`)
  })
})

describe('toSearchInputQuery', () => {
  it('q가 하나면 본문과 같이 다듬고, 여러 개면 본문처럼 빈 값이다', () => {
    expect(toSearchInputQuery(['  소유권 '])).toBe('소유권')
    expect(toSearchInputQuery(['a', 'b'])).toBe('')
  })
})

describe('구간 링크·시각', () => {
  it('시작 ms의 소수 초를 버린 초로 상세 ?t=를 만든다', () => {
    expect(toSegmentHref('Ab3_dE-fGhI', 83_999)).toBe('/videos/Ab3_dE-fGhI?t=83')
    expect(toSegmentHref('Ab3_dE-fGhI', 999)).toBe('/videos/Ab3_dE-fGhI?t=0')
    expect(formatSegmentTime(83_999)).toBe('1:23')
  })
})

describe('parseClientIp', () => {
  it.each([
    ['첫 값을 trim해 쓴다', ' 203.0.113.7 , 10.0.0.2', '203.0.113.7'],
    ['IPv6', '2001:db8::1', '2001:db8::1'],
    ['헤더가 없으면 싣지 않는다', null, null],
    ['IP 글자가 아니면 싣지 않는다', 'evil<script>', null],
    ['빈 첫 값이면 싣지 않는다', ', 203.0.113.7', null],
    ['너무 길면 싣지 않는다', '1'.repeat(46), null],
  ])('%s', (_label, forwardedFor, expected) => {
    expect(parseClientIp(forwardedFor)).toBe(expected)
  })
})
