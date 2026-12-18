import type { AdminVideoCategoryResponse } from '@aitube/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveVideoCategoryAction } from '../../../src/app/admin/(protected)/categories/actions'

const TOKEN = 'synthetic-admin-session'
const VIDEO_ID = 'Ab3_dE-fGhI'
const next = vi.hoisted(() => ({ revalidatePath: vi.fn() }))

vi.mock('next/cache', () => ({ revalidatePath: next.revalidatePath }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: TOKEN }) }) }))

beforeEach(() => {
  vi.stubEnv('API_BASE_URL', 'http://api.test')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it('PUT 본문으로 선택한 분류를 보내고 성공하면 목록을 갱신한다', async () => {
  const response: AdminVideoCategoryResponse = {
    item: {
      videoId: VIDEO_ID,
      title: null,
      channelTitle: null,
      category: 'DEV',
      source: 'admin',
      modelClassification: null,
      decidedAt: '2026-12-17T00:00:00.000Z',
    },
  }
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(response))
  vi.stubGlobal('fetch', fetchMock)

  const state = await submitCategory()

  const [url, request] = fetchMock.mock.calls[0]
  expect(new URL(String(url)).pathname).toBe(`/admin/catalog/categories/${VIDEO_ID}`)
  expect(request?.method).toBe('PUT')
  expect(request?.body).toBe(JSON.stringify({ category: 'DEV' }))
  expect(new Headers(request?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
  expect(next.revalidatePath).toHaveBeenCalledWith('/admin/categories')
  expect(state).toEqual({ ok: true, message: '분류를 저장했습니다.' })
})

it('요약을 찾을 수 없으면 갱신 없이 행에 표시할 오류를 반환한다', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 })),
  )

  expect(await submitCategory()).toEqual({ ok: false, message: '영상 요약을 찾을 수 없습니다.' })
  expect(next.revalidatePath).not.toHaveBeenCalled()
})

function submitCategory() {
  const formData = new FormData()
  formData.set('category', 'DEV')
  return saveVideoCategoryAction(VIDEO_ID, undefined, formData)
}
