import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setFeaturedVideoAction } from '../../../src/app/admin/(protected)/jobs/[videoId]/actions'
import { clearFeaturedVideoAction } from '../../../src/app/admin/(protected)/jobs/actions'

const TOKEN = 'synthetic-admin-session'
const VIDEO_ID = 'Ab3_dE-fGhI'
const REASON = '합성 추천 사유'
const ACTIONS = [
  { submit: submitFeaturedVideo, status: 200 },
  { submit: clearFeaturedVideoAction, status: 204 },
]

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

beforeEach(() => {
  vi.stubEnv('API_BASE_URL', 'http://api.test')
  next.getCookie.mockReturnValue({ value: TOKEN })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('추천 지정·해제 서버 액션', () => {
  it.each([
    {
      ...ACTIONS[0],
      paths: [['/admin/jobs'], [`/admin/jobs/${VIDEO_ID}`]],
      body: JSON.stringify({ videoId: VIDEO_ID, reasonText: REASON }),
    },
    {
      ...ACTIONS[1],
      paths: [['/admin/jobs'], ['/admin/(protected)/jobs/[videoId]', 'page']],
      body: undefined,
    },
  ])(
    '성공($status)하면 목록과 상세를 갱신하고 결과에 세션 토큰을 노출하지 않는다',
    async ({ submit, status, paths, body }) => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        status === 204
          ? new Response(null, { status })
          : Response.json({
              featured: {
                videoId: VIDEO_ID,
                featuredAt: '2026-12-16T00:00:00.000Z',
                featuredBy: 'synthetic-admin',
                reasonText: REASON,
              },
            }),
      )
      vi.stubGlobal('fetch', fetchMock)

      const result = await submit()

      expect(result).toMatchObject({ ok: true })
      expect(JSON.stringify(result)).not.toContain(TOKEN)
      const [, request] = fetchMock.mock.calls[0]
      expect(new Headers(request?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
      expect(request?.body).toBe(body)
      expect(next.revalidatePath.mock.calls).toEqual(paths)
    },
  )

  it.each(ACTIONS)('세션 만료($status 경로) 시 갱신 없이 로그인으로 보낸다', async ({ submit }) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(submit()).rejects.toThrow('redirect:/admin/login')

    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('세션이 없으면 폼 처리 전에 로그인으로 보낸다', async () => {
    next.getCookie.mockReturnValue(undefined)
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    await expect(setFeaturedVideoAction('invalid', undefined, new FormData())).rejects.toThrow(
      'redirect:/admin/login',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('잘못된 영상 ID로는 지정 API를 호출하지 않는다', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    expect(await setFeaturedVideoAction('invalid', undefined, new FormData())).toMatchObject({
      ok: false,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

function submitFeaturedVideo() {
  const formData = new FormData()
  formData.set('reasonText', REASON)
  return setFeaturedVideoAction(VIDEO_ID, undefined, formData)
}
