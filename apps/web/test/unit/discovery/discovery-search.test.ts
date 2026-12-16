import type { DiscoverySearchParams } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  findCurrentSearchPage,
  findNextSearchPage,
  formatLocalDate,
  formatSearchPageProgress,
  millisecondsUntilLocalMidnight,
  parseDiscoverySearchRequest,
  parseStoredSearchPage,
} from '../../../src/features/discovery/model/discovery-search'

const PARAMS: DiscoverySearchParams = {
  query: '합성 채널 검색',
  order: 'relevance',
  regionCode: 'KR',
  relevanceLanguage: 'ko',
  topicId: '/m/07c1v',
}
const TODAY = '2026-01-02'
const PAGE = { params: PARAMS, date: TODAY, token: 'synthetic-page-token', pageCount: 1 }
const LAST_PAGE = { ...PAGE, token: null, pageCount: 2 }

describe('채널 발굴 수집 진행 상태', () => {
  it('로컬 기준 날짜가 바뀌는 시각을 계산한다', () => {
    const now = new Date(2026, 0, 2, 23, 59, 59, 999)
    expect(formatLocalDate(now)).toBe(TODAY)
    expect(millisecondsUntilLocalMidnight(now)).toBe(1)
    expect(formatLocalDate(new Date(now.getTime() + 1))).toBe('2026-01-03')
  })

  it.each([PAGE, LAST_PAGE])('같은 조건이면 당일 진행 상태를 복원한다 (%o)', (page) => {
    const stored = parseStoredSearchPage(JSON.stringify(page))
    expect(findCurrentSearchPage(stored, { ...PARAMS }, TODAY)).toEqual(page)
  })

  it('이전 날짜의 종료 상태를 복원하지 않는다', () => {
    expect(findCurrentSearchPage(LAST_PAGE, PARAMS, '2026-01-03')).toBeNull()
  })

  it.each<Partial<DiscoverySearchParams>>([
    { query: '다른 검색어' },
    { order: 'date' },
    { regionCode: 'US' },
    { relevanceLanguage: 'en' },
    { topicId: null },
  ])('검색 조건이 달라지면 진행 상태를 복원하지 않는다 (%o)', (change) => {
    expect(findCurrentSearchPage(PAGE, { ...PARAMS, ...change }, TODAY)).toBeNull()
  })

  it.each([
    null,
    '{',
    'null',
    JSON.stringify({ ...PAGE, token: '' }),
    JSON.stringify({ ...PAGE, pageCount: undefined }),
    JSON.stringify({ ...PAGE, pageCount: 0 }),
    JSON.stringify({ ...PAGE, pageCount: 1.5 }),
  ])('유효한 진행 상태를 읽을 수 없으면 복원하지 않는다 (%s)', (raw) => {
    expect(parseStoredSearchPage(raw)).toBeNull()
  })

  it('첫 페이지 응답은 받은 페이지 수를 1로 시작한다', () => {
    expect(findNextSearchPage(PAGE.token, null, PARAMS, TODAY, TODAY)).toEqual(PAGE)
  })

  it('다음 페이지 응답은 받은 페이지 수를 하나 늘리고 최신 토큰을 저장한다', () => {
    const token = 'synthetic-next-token'
    expect(findNextSearchPage(token, PAGE, PARAMS, TODAY, TODAY)).toEqual({
      ...PAGE,
      token,
      pageCount: 2,
    })
  })

  it('마지막 페이지 응답은 늘어난 페이지 수와 종료 상태를 보관한다', () => {
    expect(findNextSearchPage(null, PAGE, PARAMS, TODAY, TODAY)).toEqual(LAST_PAGE)
  })

  it('첫 페이지에서 검색이 끝나도 종료 상태와 1페이지를 보관한다', () => {
    expect(findNextSearchPage(null, null, PARAMS, TODAY, TODAY)).toEqual({ ...PAGE, token: null })
  })

  it('응답을 기다리다가 날짜가 바뀌면 진행 상태를 저장하지 않는다', () => {
    expect(findNextSearchPage(PAGE.token, PAGE, PARAMS, TODAY, '2026-01-03')).toBeNull()
  })

  it('받은 페이지 수와 페이지당 50건으로 계산한 대략적인 결과 건수를 표시한다', () => {
    expect(formatSearchPageProgress({ ...PAGE, pageCount: 3 })).toBe(
      '이 검색에서 3페이지(약 150건) 받음',
    )
  })

  it('받은 페이지가 많아도 응답의 다음 토큰을 저장한다', () => {
    const token = 'synthetic-page-12-token'
    const page = { ...PAGE, pageCount: 11 }
    expect(findNextSearchPage(token, page, PARAMS, TODAY, TODAY)).toEqual({
      ...PAGE,
      token,
      pageCount: 12,
    })
  })
})

describe('채널 발굴 서버 액션 입력', () => {
  it('첫 페이지에는 토큰을 보내지 않고, 다음 페이지에는 명시된 토큰을 보낸다', () => {
    expect(parseDiscoverySearchRequest(PARAMS)).toEqual(PARAMS)
    expect(parseDiscoverySearchRequest({ ...PARAMS, pageToken: PAGE.token })).toEqual({
      ...PARAMS,
      pageToken: PAGE.token,
    })
  })

  it.each([
    null,
    { ...PARAMS, query: [] },
    { ...PARAMS, order: '__proto__' },
    { ...PARAMS, regionCode: null },
    { ...PARAMS, relevanceLanguage: null },
    { ...PARAMS, topicId: '' },
    { ...PARAMS, pageToken: 10 },
  ])('계약에 맞지 않는 입력을 거부한다 (%o)', (input) => {
    expect(parseDiscoverySearchRequest(input)).toBeNull()
  })
})
