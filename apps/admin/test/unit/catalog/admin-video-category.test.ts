import { afterEach, expect, it, vi } from 'vitest'
import { fetchVideoCategories } from '../../../src/features/catalog/api/admin-video-category'
import { parseCategoryListQuery } from '../../../src/features/catalog/model/video-category'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('URL의 분류 없음 필터와 페이지 커서를 관리자 목록 API 쿼리로 전달한다', async () => {
  vi.stubEnv('API_BASE_URL', 'http://api.test')
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ items: [], nextCursor: null }))
  vi.stubGlobal('fetch', fetchMock)
  const cursor = 'WyJzeW50aGV0aWMiXQ'

  await fetchVideoCategories(
    'synthetic-admin-session',
    parseCategoryListQuery({ category: 'none', cursor }),
  )

  const url = new URL(String(fetchMock.mock.calls[0][0]))
  expect(url.pathname).toBe('/admin/catalog/categories')
  expect([...url.searchParams]).toEqual([
    ['category', 'none'],
    ['cursor', cursor],
  ])
})
