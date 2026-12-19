import { describe, expect, it } from 'vitest'
import {
  formatLikeCount,
  formatViewCount,
  toCalendarDate,
} from '../../../src/features/public-video/model/video-display'

const FETCHED_AT = '2026-12-01T00:00:00.000Z'

describe('formatViewCount·formatLikeCount', () => {
  it.each([
    [8210, { value: '8,210', unit: '회' }],
    [10_000, { value: '1', unit: '만회' }],
    [35_400, { value: '3.5', unit: '만회' }],
    [1_234_567, { value: '123', unit: '만회' }],
  ])('조회수 %d는 만 단위로 줄이거나 쉼표로 쓴다', (viewCount, expected) => {
    expect(formatViewCount({ viewCount, likeCount: 0, fetchedAt: FETCHED_AT })).toEqual(expected)
  })

  it('좋아요는 쉼표로 쓰고, 수치가 없거나 좋아요가 비공개면 "—"다', () => {
    expect(formatLikeCount({ viewCount: 1, likeCount: 1483, fetchedAt: FETCHED_AT })).toEqual({
      value: '1,483',
      unit: '개',
    })
    expect(formatLikeCount({ viewCount: 1, likeCount: null, fetchedAt: FETCHED_AT })).toEqual({
      value: '—',
      unit: '',
    })
    expect(formatLikeCount(null)).toEqual({ value: '—', unit: '' })
    expect(formatViewCount(null)).toEqual({ value: '—', unit: '' })
  })
})

describe('toCalendarDate', () => {
  it('서울 날짜로 년·월·일·요일을 나누고, 게시일이 없으면 null이다', () => {
    // UTC 11월 24일 15시 = 서울 11월 25일(수) 0시
    expect(toCalendarDate('2026-11-24T15:00:00.000Z')).toEqual({
      isoDate: '2026-11-25',
      year: '2026',
      month: '11',
      day: '25',
      weekday: '수',
      shortDate: '11.25',
      dotDate: '2026.11.25',
    })
    expect(toCalendarDate('2026-03-05T00:00:00.000Z')).toMatchObject({
      month: '3',
      day: '5',
      shortDate: '03.05',
    })
    expect(toCalendarDate(null)).toBeNull()
  })
})
