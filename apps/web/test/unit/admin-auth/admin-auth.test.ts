import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createAdminSessionCookie,
  createExpiredAdminSessionCookie,
  fetchAdminSessionState,
  loginAdmin,
  logoutAdmin,
} from '../../../src/features/admin-auth/api/admin-auth'

const BASE_URL = 'http://127.0.0.1:1/다른/경로'
const TOKEN = 'synthetic-session-token-0001'
const EXPIRES_AT = '2026-12-08T08:00:00.000Z'
const PASSWORD = 'synthetic-password-0001'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('관리자 로그인(loginAdmin)', () => {
  it('고정 경로로 JSON POST를 캐시 없이 보내고 토큰·만료 시각을 돌려준다', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ token: TOKEN, expiresAt: EXPIRES_AT }))

    expect(await loginAdmin('synthetic-admin', PASSWORD, { baseUrl: BASE_URL, fetchImpl })).toEqual(
      { ok: true, token: TOKEN, expiresAt: new Date(EXPIRES_AT) },
    )
    expect(fetchImpl).toHaveBeenCalledWith(new URL('/admin/auth/login', BASE_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'synthetic-admin', password: PASSWORD }),
      cache: 'no-store',
    })
  })

  it.each([
    [401, '아이디 또는 비밀번호가 올바르지 않습니다.'],
    [429, '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.'],
    [503, '관리자 로그인이 설정되지 않았습니다.'],
    [500, '로그인 API가 오류 상태코드(500)를 반환했습니다.'],
  ])('상태코드 %i는 응답 원문 없이 정해진 안내만 돌려준다', async (status, message) => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('합성 내부 오류', { status }))
    expect(await loginAdmin('synthetic-admin', PASSWORD, { baseUrl: BASE_URL, fetchImpl })).toEqual(
      { ok: false, message },
    )
  })

  it('응답 원문에 입력 비밀번호가 섞여도 결과에 싣지 않는다', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(`합성 내부 오류 ${PASSWORD}`, { status: 401 }))
    const result = await loginAdmin('synthetic-admin', PASSWORD, { baseUrl: BASE_URL, fetchImpl })
    expect(JSON.stringify(result)).not.toContain(PASSWORD)
  })

  it('연결 실패는 예외 없이 연결 불가 결과를 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error('합성 연결 오류'))
    expect(await loginAdmin('synthetic-admin', PASSWORD, { baseUrl: BASE_URL, fetchImpl })).toEqual(
      { ok: false, message: '로그인 API에 연결할 수 없습니다.' },
    )
  })

  it.each([
    ['토큰 형식이 다른', { token: '짧음', expiresAt: EXPIRES_AT }],
    ['만료 시각이 시각이 아닌', { token: TOKEN, expiresAt: '시각 아님' }],
  ])('%s 성공 응답은 형식 오류 실패로 돌려준다', async (_label, body) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body))
    expect(await loginAdmin('synthetic-admin', PASSWORD, { baseUrl: BASE_URL, fetchImpl })).toEqual(
      { ok: false, message: '로그인 응답 형식이 올바르지 않습니다.' },
    )
  })
})

describe('관리자 세션 확인·로그아웃', () => {
  it('세션 확인은 Bearer 헤더로 고정 경로를 캐시 없이 조회한다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}))
    expect(await fetchAdminSessionState(TOKEN, { baseUrl: BASE_URL, fetchImpl })).toBe('valid')
    expect(fetchImpl).toHaveBeenCalledWith(new URL('/admin/auth/session', BASE_URL), {
      headers: { authorization: `Bearer ${TOKEN}` },
      cache: 'no-store',
    })
  })

  it.each([
    ['401', new Response('{}', { status: 401 }), 'invalid'],
    ['500', new Response('{}', { status: 500 }), 'unavailable'],
    ['연결 실패', new Error('합성 연결 오류'), 'unavailable'],
  ])('세션 확인 응답이 %s이면 %s', async (_label, outcome, expected) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      if (outcome instanceof Error) throw outcome
      return outcome
    })
    expect(await fetchAdminSessionState(TOKEN, { baseUrl: BASE_URL, fetchImpl })).toBe(expected)
  })

  it('쿠키가 없거나 형식이 다른 토큰은 요청 없이 invalid이고, 로그아웃도 보내지 않는다', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    for (const token of [undefined, 'short', `${TOKEN}\nX-Admin: true`, 'a'.repeat(129)]) {
      expect(await fetchAdminSessionState(token, { baseUrl: BASE_URL, fetchImpl })).toBe('invalid')
    }
    await logoutAdmin('짧음', { baseUrl: BASE_URL, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('로그아웃은 Bearer 헤더로 POST하고 연결이 실패해도 예외를 내보내지 않는다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error('합성 연결 오류'))
    await expect(logoutAdmin(TOKEN, { baseUrl: BASE_URL, fetchImpl })).resolves.toBeUndefined()
    expect(fetchImpl).toHaveBeenCalledWith(new URL('/admin/auth/logout', BASE_URL), {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      cache: 'no-store',
    })
  })
})

describe('관리자 세션 쿠키', () => {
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
