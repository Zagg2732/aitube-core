import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createAdminSessionCookie,
  createExpiredAdminSessionCookie,
  readAdminSessionState,
  toAdminSessionCookie,
} from '../../../src/features/admin-auth/api/session'

const TOKEN = 'synthetic-session-token-0001'
const EXPIRES_AT = '2026-12-08T08:00:00.000Z'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('관리자 세션 판정(readAdminSessionState)', () => {
  it.each([
    [200, 'valid'],
    [401, 'invalid'],
    [500, 'unavailable'],
  ])('세션 확인 응답이 %i이면 %s', async (status, expected) => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        async () => new Response(JSON.stringify({ expiresAt: EXPIRES_AT }), { status }),
      ),
    )
    expect(await readAdminSessionState(TOKEN)).toBe(expected)
  })

  it('쿠키가 없거나 형식이 다른 토큰은 요청 없이 invalid다', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    for (const token of [undefined, 'short', `${TOKEN}\nX-Admin: true`, 'a'.repeat(129)]) {
      expect(await readAdminSessionState(token)).toBe('invalid')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('관리자 세션 쿠키', () => {
  it('로그인 응답의 토큰·만료 시각으로 세션 쿠키를 만든다', () => {
    expect(toAdminSessionCookie({ token: TOKEN, expiresAt: EXPIRES_AT })).toMatchObject({
      value: TOKEN,
      expires: new Date(EXPIRES_AT),
    })
  })

  it.each([
    ['본문이 null인', null],
    ['토큰이 없는', { expiresAt: EXPIRES_AT }],
    ['토큰 형식이 다른', { token: '짧음', expiresAt: EXPIRES_AT }],
    ['만료 시각이 시각이 아닌', { token: TOKEN, expiresAt: '시각 아님' }],
  ])('%s 로그인 응답은 쿠키로 만들지 않는다', (_label, body) => {
    expect(toAdminSessionCookie(body)).toBeNull()
  })

  it('HttpOnly·SameSite=Strict·Path=/admin, 서버 세션과 같은 만료이고 로그아웃 쿠키는 과거 만료다', () => {
    const expires = new Date(EXPIRES_AT)
    const base = {
      name: 'aitube_admin_session',
      value: TOKEN,
      httpOnly: true,
      sameSite: 'strict',
      path: '/admin',
      expires,
      secure: true,
    }
    expect(createAdminSessionCookie(TOKEN, expires, true)).toEqual(base)
    expect(createExpiredAdminSessionCookie(true)).toEqual({
      ...base,
      value: '',
      expires: new Date(0),
    })
  })

  it.each([
    ['production', true],
    ['development', false],
  ])('Secure 기본값은 NODE_ENV=%s이면 %s다', (nodeEnv, isSecure) => {
    vi.stubEnv('NODE_ENV', nodeEnv)
    expect(createAdminSessionCookie(TOKEN, new Date(EXPIRES_AT)).secure).toBe(isSecure)
  })
})
