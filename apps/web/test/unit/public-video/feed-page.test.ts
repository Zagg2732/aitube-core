import { describe, expect, it } from 'vitest'
import { toNextPageHref } from '../../../src/features/public-video/model/feed-page'

describe('toNextPageHref', () => {
  it('nextCursor로 다음 쪽 링크를 만들고, 없으면 링크가 없다', () => {
    expect(toNextPageHref('Wy+/=')).toBe('/?cursor=Wy%2B%2F%3D')
    expect(toNextPageHref(null)).toBeNull()
  })
})
