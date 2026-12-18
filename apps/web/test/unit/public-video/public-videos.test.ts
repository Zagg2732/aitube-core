import { afterEach, expect, it, vi } from 'vitest'
import { fetchPublicVideos } from '../../../src/features/public-video/api/public-videos'
import { parseFeedQuery } from '../../../src/features/public-video/model/feed-page'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each([
  ['있으면 쿼리로 전달하고', { cursor: 'WyJzeW50aGV0aWMiXQ' }, [['cursor', 'WyJzeW50aGV0aWMiXQ']]],
  ['없으면 쿼리 없이 보낸다', {}, []],
])('URL 커서가 %s', async (_label, searchParams, expectedQuery) => {
  vi.stubEnv('API_BASE_URL', 'http://api.test')
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ items: [], nextCursor: null, featured: null }))
  vi.stubGlobal('fetch', fetchMock)

  await fetchPublicVideos(parseFeedQuery(searchParams))

  const url = new URL(String(fetchMock.mock.calls[0][0]))
  expect(url.pathname).toBe('/public/videos')
  expect([...url.searchParams]).toEqual(expectedQuery)
})
