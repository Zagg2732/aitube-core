import type { SearchResponse, SearchResultItem } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SearchResults } from '../../../src/features/search/components/SearchResults'

const LINK_PATTERN = /<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gs
const TAG_PATTERN = /<[^>]+>/g

describe('검색 결과(SearchResults)', () => {
  it('구간은 "m:ss · 발췌" 상세 시각 링크, 제목·요약만 일치하면 표시와 상세 링크만 둔다', () => {
    const html = renderResults({
      ok: true,
      body: {
        query: '소유권',
        mode: 'keyword',
        results: [
          createItem({
            videoId: 'Ab3_dE-fGhI',
            segments: [
              { startMs: 83_999, excerpt: '소유권 이동' },
              { startMs: 600_000, excerpt: '빌림 규칙' },
            ],
          }),
          createItem({ videoId: 'Zz9_yX-wVuT', title: '메타 영상', matchedMeta: true }),
        ],
      },
    })

    expect(readLinks(html)).toEqual([
      ['/videos/Ab3_dE-fGhI', '구간 영상'],
      ['/videos/Ab3_dE-fGhI?t=83', '1:23 · 소유권 이동'],
      ['/videos/Ab3_dE-fGhI?t=600', '10:00 · 빌림 규칙'],
      ['/videos/Zz9_yX-wVuT', '메타 영상'],
    ])
    expect(html).toContain('제목·요약 일치')
    expect(html).not.toContain('keyword')
  })

  it.each([
    [
      '0건이면 찾지 못했다는 안내',
      { ok: true, body: { query: 'q', mode: 'hybrid', results: [] } },
      'role="status"',
      '맞는 영상 구간을 찾지 못했습니다',
    ],
    [
      '429면 잠시 후 다시 안내',
      {
        ok: false,
        failure: 'http',
        status: 429,
        message: '검색 요청이 많습니다. 잠시 후 다시 검색하세요.',
      },
      'role="status"',
      '잠시 후 다시 검색하세요',
    ],
    [
      '503(동시 실행 한도 초과)도 오류가 아닌 안내',
      {
        ok: false,
        failure: 'http',
        status: 503,
        message: '검색 요청이 몰리고 있습니다. 잠시 후 다시 검색하세요.',
      },
      'role="status"',
      '검색 요청이 몰리고 있습니다',
    ],
    [
      '장애면 실패 안내',
      { ok: false, failure: 'unreachable', message: '검색 결과를 불러오지 못했습니다.' },
      'role="alert"',
      'API에 연결할 수 없습니다',
    ],
  ] as const)('%s', (_label, result, role, text) => {
    const html = renderResults(result as ApiResult<SearchResponse>)
    expect(html).toContain(role)
    expect(html).toContain(text)
    expect(readLinks(html)).toEqual([])
  })
})

function renderResults(result: ApiResult<SearchResponse>): string {
  return renderToStaticMarkup(createElement(SearchResults, { query: '소유권', result }))
}

function readLinks(html: string): string[][] {
  return [...html.matchAll(LINK_PATTERN)].map(([, href, inner]) => [
    href,
    inner.replace(TAG_PATTERN, '').replaceAll('&amp;', '&'),
  ])
}

function createItem(overrides: Partial<SearchResultItem>): SearchResultItem {
  return {
    videoId: 'Ab3_dE-fGhI',
    title: '구간 영상',
    channelTitle: '채널',
    thumbnailUrl: 'https://i.ytimg.com/vi/Ab3_dE-fGhI/hqdefault.jpg',
    segments: [],
    matchedMeta: false,
    ...overrides,
  }
}
