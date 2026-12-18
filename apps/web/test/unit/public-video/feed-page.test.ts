import { describe, expect, it } from 'vitest'
import { parseFeedQuery, toNextPageHref } from '../../../src/features/public-video/model/feed-page'

describe('parseFeedQuery', () => {
  it.each([['ETC'], ['UNCLASSIFIED'], ['XYZ'], ['news'], [''], [['NEWS', 'WORK']]])(
    '탭에 없는 분류 %j는 모르는 분류(null)다',
    (c) => {
      expect(parseFeedQuery({ c })).toBeNull()
    },
  )
})

describe('toNextPageHref', () => {
  it('다음 쪽 링크는 분류를 유지하고(메인은 c 없음), nextCursor가 없으면 링크가 없다', () => {
    expect(toNextPageHref('NEWS', 'Wy+/=')).toBe('/?c=NEWS&cursor=Wy%2B%2F%3D')
    expect(toNextPageHref('DEV', 'Wy+/=')).toBe('/?cursor=Wy%2B%2F%3D')
    expect(toNextPageHref('NEWS', null)).toBeNull()
  })
})
