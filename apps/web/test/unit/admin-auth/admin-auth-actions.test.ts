import { afterEach, describe, expect, it, vi } from 'vitest'
import { loginAction } from '../../../src/app/admin/login/actions'
import { logoutAction } from '../../../src/features/admin-auth/api/session-actions'

const TOKEN = 'synthetic-session-token-0001'

// 실제 서버 액션을 실행하기 위한 Next 경계만 가짜로 둔다
const next = vi.hoisted(() => ({
  setCookie: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`)
  }),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'aitube_admin_session' ? { value: TOKEN } : undefined),
    set: next.setCookie,
  }),
}))
vi.mock('next/navigation', () => ({ redirect: next.redirect }))

afterEach(() => {
  vi.unstubAllGlobals()
  next.setCookie.mockClear()
  next.redirect.mockClear()
})

describe('로그인 서버 액션(loginAction)', () => {
  it('성공하면 세션 쿠키를 쓰고 "채널 판정" 진입 화면(2차 판정)으로 보낸다', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ token: TOKEN, expiresAt: '2099-01-01T00:00:00.000Z' })),
    )
    const formData = new FormData()
    formData.set('username', 'synthetic-admin')
    formData.set('password', 'synthetic-password-0001')

    await expect(loginAction(undefined, formData)).rejects.toThrow('redirect:/admin/review')
    expect(next.setCookie).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'aitube_admin_session', value: TOKEN }),
    )
  })

  it('성공 상태라도 토큰이 없는 비정상 응답이면 쿠키를 쓰지 않고 폼 안내를 돌려준다', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json(null)))
    const formData = new FormData()
    formData.set('username', 'synthetic-admin')
    formData.set('password', 'synthetic-password-0001')

    expect(await loginAction(undefined, formData)).toEqual({
      message: '로그인 응답 형식이 올바르지 않습니다.',
    })
    expect(next.setCookie).not.toHaveBeenCalled()
  })
})

describe('로그아웃 서버 액션(logoutAction)', () => {
  it('상류 로그아웃이 실패해도 세션 쿠키를 만료시키고 로그인으로 보낸다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(logoutAction()).rejects.toThrow('redirect:/admin/login')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(next.setCookie).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'aitube_admin_session', value: '', expires: new Date(0) }),
    )
  })
})
