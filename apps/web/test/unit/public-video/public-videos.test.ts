import { afterEach, expect, it, vi } from 'vitest'
import { fetchPublicVideos } from '../../../src/features/public-video/api/public-videos'
import { parseFeedQuery } from '../../../src/features/public-video/model/feed-page'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each([
  [
    '분류와 커서를 쿼리로 전달하고',
    { c: 'NEWS', cursor: 'WyJzeW50aGV0aWMiXQ' },
    [
      ['category', 'NEWS'],
      ['cursor', 'WyJzeW50aGV0aWMiXQ'],
    ],
  ],
  ['없으면 쿼리 없이(메인) 보낸다', {}, []],
])('URL 분류·커서가 %s', async (_label, searchParams, expectedQuery) => {
  vi.stubEnv('API_BASE_URL', 'http://api.test')
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ items: [], nextCursor: null, featured: null }))
  vi.stubGlobal('fetch', fetchMock)
  const query = parseFeedQuery(searchParams)
  expect(query).not.toBeNull()

  await fetchPublicVideos(query as NonNullable<typeof query>)

  const url = new URL(String(fetchMock.mock.calls[0][0]))
  expect(url.pathname).toBe('/public/videos')
  expect([...url.searchParams]).toEqual(expectedQuery)
})
