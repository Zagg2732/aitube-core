import { afterEach, expect, it, vi } from 'vitest'
import { fetchSearchResults } from '../../../src/features/search/api/search'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each([
  ['접속자 IP를 x-aitube-client-ip로 싣는다', '203.0.113.7', '203.0.113.7'],
  ['IP가 없으면 헤더를 싣지 않는다', null, null],
])('검색어를 q로 보내고 %s', async (_label, clientIp, expectedHeader) => {
  vi.stubEnv('API_BASE_URL', 'http://api.test')
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ query: 'a b', mode: 'hybrid', results: [] }))
  vi.stubGlobal('fetch', fetchMock)

  await fetchSearchResults('a b', clientIp)

  const [url, init] = fetchMock.mock.calls[0]
  expect(new URL(String(url)).pathname).toBe('/search')
  expect(new URL(String(url)).searchParams.get('q')).toBe('a b')
  expect(new Headers(init?.headers).get('x-aitube-client-ip')).toBe(expectedHeader)
  expect(init?.cache).toBe('no-store')
})
