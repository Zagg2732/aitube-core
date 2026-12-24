import type { AdminFeaturedVideoResponse } from '@aitube/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  deleteFeaturedVideo,
  fetchFeaturedVideo,
  saveFeaturedVideo,
} from '../../../src/features/catalog/api/admin-featured-video'

const TOKEN = 'synthetic-admin-token'
const VIDEO_ID = 'Ab3_dE-fGhI'
const FEATURED: AdminFeaturedVideoResponse = {
  featured: {
    videoId: VIDEO_ID,
    featuredAt: '2026-12-16T00:00:00.000Z',
    featuredBy: 'synthetic-admin',
    reasonText: '합성 사유',
    title: '합성 추천 영상',
    channelTitle: '합성 채널',
    thumbnailUrl: null,
  },
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('관리자 추천 API', () => {
  it.each([FEATURED, { featured: null }])('GET 200의 지정 정보를 반환한다', async (body) => {
    const fetchMock = stubApiResponse(Response.json(body))

    expect(await fetchFeaturedVideo(TOKEN)).toEqual({ ok: true, body })
    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(String(url)).pathname).toBe('/admin/catalog/featured')
    expect(init?.method ?? 'GET').toBe('GET')
  })

  it('PUT으로 영상 ID와 사유를 보내고 200 지정 정보를 반환한다', async () => {
    const fetchMock = stubApiResponse(Response.json(FEATURED))
    const request = { videoId: VIDEO_ID, reasonText: '합성 사유' }

    expect(await saveFeaturedVideo(TOKEN, request)).toEqual({ ok: true, body: FEATURED })
    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(String(url)).pathname).toBe('/admin/catalog/featured')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual(request)
  })

  it('DELETE 204를 본문 없이 성공으로 반환한다', async () => {
    const fetchMock = stubApiResponse(new Response(null, { status: 204 }))

    expect(await deleteFeaturedVideo(TOKEN)).toEqual({ ok: true, body: undefined })
    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(String(url)).pathname).toBe('/admin/catalog/featured')
    expect(init?.method).toBe('DELETE')
    expect(init?.body).toBeUndefined()
  })

  it('GET 401을 로그인 필요 상태로 반환한다', async () => {
    stubApiResponse(new Response(null, { status: 401 }))

    expect(await fetchFeaturedVideo(TOKEN)).toMatchObject({ ok: false, failure: 'unauthorized' })
  })

  it('PUT 409에 지정 조건과 동시 요청 안내를 반환한다', async () => {
    stubApiResponse(new Response(null, { status: 409 }))

    expect(await saveFeaturedVideo(TOKEN, { videoId: VIDEO_ID })).toEqual({
      ok: false,
      failure: 'http',
      status: 409,
      message:
        '요약이 없거나 승인 채널이 아닌 영상은 추천할 수 없습니다. (동시에 다른 지정이 반영됐다면 새로고침 후 다시 시도하세요.)',
    })
  })
})

function stubApiResponse(response: Response) {
  vi.stubEnv('API_BASE_URL', 'http://api.test')
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
