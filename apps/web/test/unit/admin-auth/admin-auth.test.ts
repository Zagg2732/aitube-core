import { describe, expect, it, vi } from 'vitest'
import {
  adminSessionCookie,
  checkAdminSession,
  expiredAdminSessionCookie,
  loginAdmin,
  logoutAdmin,
} from '../../../src/features/admin-auth/api/admin-auth'

const baseUrl = 'http://127.0.0.1:1/다른/경로'
const token = 'synthetic-session-token-0001'
const expiresAt = '2026-12-08T08:00:00.000Z'
const password = 'synthetic-password-0001'

describe('관리자 로그인(loginAdmin)', () => {
  it('고정 경로로 JSON POST를 캐시 없이 보내고 토큰·만료 시각을 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ token, expiresAt }))

    expect(await loginAdmin('synthetic-admin', password, { baseUrl, fetchImpl })).toEqual({
      ok: true,
      token,
      expiresAt: new Date(expiresAt),
    })
    expect(fetchImpl).toHaveBeenCalledWith(new URL('/admin/auth/login', baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'synthetic-admin', password }),
      cache: 'no-store',
    })
  })

  it.each([
    [401, '아이디 또는 비밀번호가 올바르지 않습니다.'],
    [429, '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.'],
    [503, '관리자 로그인이 설정되지 않았습니다.'],
    [500, '로그인 API가 오류 상태코드(500)를 반환했습니다.'],
  ])('상태코드 %i는 응답 원문·입력값 없이 정해진 안내만 돌려준다', async (status, message) => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(`합성 내부 오류 ${password}`, { status }))
    const result = await loginAdmin('synthetic-admin', password, { baseUrl, fetchImpl })
    expect(result).toEqual({ ok: false, message })
    expect(JSON.stringify(result)).not.toContain(password)
  })

  it('연결 실패와 형식이 다른 성공 응답은 예외 없이 실패로 돌려준다', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error(`합성 연결 오류 ${password}`))
      .mockResolvedValueOnce(Response.json({ token: '짧음', expiresAt }))
      .mockResolvedValueOnce(Response.json({ token, expiresAt: '시각 아님' }))
    expect(await loginAdmin('synthetic-admin', password, { baseUrl, fetchImpl })).toEqual({
      ok: false,
      message: '로그인 API에 연결할 수 없습니다.',
    })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(await loginAdmin('synthetic-admin', password, { baseUrl, fetchImpl })).toEqual({
        ok: false,
        message: '로그인 응답 형식이 올바르지 않습니다.',
      })
    }
  })
})

describe('관리자 세션 확인·로그아웃', () => {
  it('세션 확인은 Bearer 헤더로 고정 경로를 조회해 200·401·그 밖을 valid·invalid·unavailable로 나눈다', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ expiresAt }))
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockRejectedValueOnce(new Error('합성 연결 오류'))

    const states = []
    for (let call = 0; call < 4; call += 1) {
      states.push(await checkAdminSession(token, { baseUrl, fetchImpl }))
    }
    expect(states).toEqual(['valid', 'invalid', 'unavailable', 'unavailable'])
    expect(fetchImpl).toHaveBeenCalledWith(new URL('/admin/auth/session', baseUrl), {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
  })

  it('쿠키가 없거나 형식이 다른 토큰은 요청 없이 invalid이고, 로그아웃도 보내지 않는다', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    for (const value of [undefined, '', 'short', `${token}\nX-Admin: true`, 'a'.repeat(129)]) {
      expect(await checkAdminSession(value, { baseUrl, fetchImpl })).toBe('invalid')
    }
    await logoutAdmin('짧음', { baseUrl, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('로그아웃은 Bearer 헤더로 POST하고 연결이 실패해도 예외를 내보내지 않는다', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockRejectedValueOnce(new Error('합성 연결 오류'))
    await logoutAdmin(token, { baseUrl, fetchImpl })
    await expect(logoutAdmin(token, { baseUrl, fetchImpl })).resolves.toBeUndefined()
    expect(fetchImpl).toHaveBeenCalledWith(new URL('/admin/auth/logout', baseUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
  })
})

describe('관리자 세션 쿠키', () => {
  it('HttpOnly·SameSite=Strict·Path=/admin, 서버 세션과 같은 만료이고 Secure는 실제 배포에서만 켠다', () => {
    const expires = new Date(expiresAt)
    const base = {
      name: 'aitube_admin_session',
      value: token,
      httpOnly: true,
      sameSite: 'strict',
      path: '/admin',
      expires,
    }
    expect(adminSessionCookie(token, expires, true)).toEqual({ ...base, secure: true })
    expect(adminSessionCookie(token, expires, false)).toEqual({ ...base, secure: false })
    expect(expiredAdminSessionCookie(true)).toEqual({
      ...base,
      value: '',
      expires: new Date(0),
      secure: true,
    })
  })

  it('Secure 기본값은 NODE_ENV=production 여부를 따른다', () => {
    vi.stubEnv('NODE_ENV', 'production')
    try {
      expect(adminSessionCookie(token, new Date(expiresAt)).secure).toBe(true)
    } finally {
      vi.unstubAllEnvs()
    }
    vi.stubEnv('NODE_ENV', 'development')
    try {
      expect(adminSessionCookie(token, new Date(expiresAt)).secure).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
