import { afterEach, describe, expect, it, vi } from 'vitest'
import { collectApprovedChannelsAction } from '../../../src/app/admin/(protected)/channels/actions'
import { collectDiscoverySearchAction } from '../../../src/app/admin/(protected)/discovery/actions'
import { collectDiscoveryUploadsAction } from '../../../src/app/admin/(protected)/review/actions'
import { fetchDiscoverySearchDefaults } from '../../../src/features/discovery/api/discovery-collection'

const SESSION_TOKEN = 'synthetic-session-token'
const SEARCH = {
  query: '합성 채널 검색',
  order: 'relevance',
  regionCode: 'KR',
  relevanceLanguage: 'ko',
  topicId: null,
}
const SEARCH_RESULT = {
  searchCount: 2,
  uniqueChannelCount: 2,
  evaluatedCount: 2,
  counts: { pass: 2, review: 0, reject: 0 },
  written: 2,
  nextPageToken: 'synthetic-page-token',
  estimatedQuotaUnits: 101,
}
const UPLOADS_RESULT = {
  targetCount: 1,
  succeeded: 1,
  failures: [],
  videoCount: 2,
  calls: 1,
  estimatedQuotaUnits: 1,
  quotaStop: null,
}
const APPROVED_RESULT = {
  items: [{ channelId: 'synthetic-channel', status: 'busy', videoCount: 0 }],
}

const next = vi.hoisted(() => ({
  getCookie: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`)
  }),
  revalidatePath: vi.fn(),
}))

vi.mock('next/headers', () => ({ cookies: async () => ({ get: next.getCookie }) }))
vi.mock('next/navigation', () => ({ redirect: next.redirect }))
vi.mock('next/cache', () => ({ revalidatePath: next.revalidatePath }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('관리자 수집 API 배선', () => {
  it('검색 기본값과 허용 선택지를 조회한다', async () => {
    const defaults = { ...SEARCH, orders: ['relevance', 'date'], topicIds: [null, '/m/07c1v'] }
    const fetchMock = stubApiResponse(Response.json(defaults))

    expect(await fetchDiscoverySearchDefaults(SESSION_TOKEN)).toEqual({ ok: true, body: defaults })
    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(String(url)).pathname).toBe('/admin/discovery/searches/defaults')
    expect(init?.method ?? 'GET').toBe('GET')
  })

  it.each([
    {
      submit: () => collectDiscoverySearchAction({ ...SEARCH, pageToken: 'synthetic-input-token' }),
      path: '/admin/discovery/searches',
      request: { ...SEARCH, pageToken: 'synthetic-input-token' },
      response: SEARCH_RESULT,
      refresh: ['/admin/discovery', '/admin/review'],
    },
    {
      submit: collectDiscoveryUploadsAction,
      path: '/admin/discovery/uploads',
      request: undefined,
      response: UPLOADS_RESULT,
      refresh: ['/admin/review', '/admin/discovery'],
    },
    {
      submit: collectApprovedChannelsAction,
      path: '/admin/discovery/channels/approved/collections',
      request: undefined,
      response: APPROVED_RESULT,
      refresh: ['/admin/channels'],
    },
  ])('$path 수집 후 관련 화면을 갱신한다', async ({ submit, path, request, response, refresh }) => {
    next.getCookie.mockReturnValue({ value: SESSION_TOKEN })
    const fetchMock = stubApiResponse(Response.json(response))

    const result = await submit()

    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(String(url)).pathname).toBe(path)
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(request && JSON.stringify(request))
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${SESSION_TOKEN}`)
    expect(result).toEqual({ ok: true, body: response })
    expect(next.revalidatePath.mock.calls.map(([route]) => route)).toEqual(refresh)
  })

  it('검색 API가 페이지 토큰 만료를 응답하면 갱신 없이 다시 시작하라는 안내를 반환한다', async () => {
    next.getCookie.mockReturnValue({ value: SESSION_TOKEN })
    stubApiResponse(Response.json({ code: 'PAGE_TOKEN_EXPIRED' }, { status: 409 }))

    expect(await collectDiscoverySearchAction({ ...SEARCH, pageToken: 'expired-token' })).toEqual({
      ok: false,
      failure: 'http',
      status: 409,
      message: '검색이 만료되었습니다. 처음부터 다시 수집하세요',
    })
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('세션이 없으면 API를 호출하기 전에 로그인으로 보낸다', async () => {
    next.getCookie.mockReturnValue(undefined)
    const fetchMock = stubApiResponse(Response.json(APPROVED_RESULT))

    await expect(collectApprovedChannelsAction()).rejects.toThrow('redirect:/admin/login')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('수집 API가 세션을 거부하면 로그인으로 보내고 목록을 갱신하지 않는다', async () => {
    next.getCookie.mockReturnValue({ value: SESSION_TOKEN })
    stubApiResponse(new Response(null, { status: 401 }))

    await expect(collectDiscoveryUploadsAction()).rejects.toThrow('redirect:/admin/login')
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })
})

function stubApiResponse(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
