import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fetchAdminSession,
  loginAdmin,
  logoutAdmin,
} from '../../../src/features/admin-auth/api/admin-auth'

type Respond = () => Promise<Response>

const BASE_URL = 'http://api.test'
const TOKEN = 'synthetic-session-token-0001'
const EXPIRES_AT = '2026-12-08T08:00:00.000Z'
const PASSWORD = 'synthetic-password-0001'

beforeEach(() => {
  vi.stubEnv('API_BASE_URL', BASE_URL)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('관리자 로그인 HTTP(loginAdmin)', () => {
  it('고정 경로로 JSON POST를 캐시 없이 보내고 응답 본문을 그대로 돌려준다', async () => {
    const body = { token: TOKEN, expiresAt: EXPIRES_AT }
    const fetchMock = stubFetch(async () => Response.json(body))

    expect(await loginAdmin('synthetic-admin', PASSWORD)).toEqual({ ok: true, body })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/auth/login`)
    expect(init).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ username: 'synthetic-admin', password: PASSWORD }),
      cache: 'no-store',
    })
  })

  it.each([
    [401, '아이디 또는 비밀번호가 올바르지 않습니다.'],
    [429, '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.'],
    [503, '관리자 로그인이 설정되지 않았습니다.'],
    [500, '로그인 API가 오류 상태코드(500)를 반환했습니다.'],
  ])('상태코드 %i는 응답 원문 없이 로그인 안내만 돌려준다', async (status, message) => {
    stubFetch(async () => new Response('합성 내부 오류', { status }))
    expect(await loginAdmin('synthetic-admin', PASSWORD)).toEqual({
      ok: false,
      failure: 'http',
      status,
      message,
    })
  })

  it('응답 원문에 입력 비밀번호가 섞여도 결과에 싣지 않는다', async () => {
    stubFetch(async () => new Response(`합성 내부 오류 ${PASSWORD}`, { status: 401 }))
    expect(JSON.stringify(await loginAdmin('synthetic-admin', PASSWORD))).not.toContain(PASSWORD)
  })

  it('연결 실패는 로그인 전용 안내를 돌려준다', async () => {
    stubFetch(() => Promise.reject(new TypeError('fetch failed')))
    expect(await loginAdmin('synthetic-admin', PASSWORD)).toMatchObject({
      ok: false,
      failure: 'unreachable',
      message: '로그인 API에 연결할 수 없습니다.',
    })
  })
})

describe('관리자 세션 확인·로그아웃 HTTP', () => {
  it('세션 확인은 Bearer 헤더로 고정 경로를 조회한다', async () => {
    const fetchMock = stubFetch(async () => Response.json({ expiresAt: EXPIRES_AT }))
    expect(await fetchAdminSession(TOKEN)).toEqual({ ok: true, body: { expiresAt: EXPIRES_AT } })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/auth/session`)
    expect(init?.headers).toEqual({ authorization: `Bearer ${TOKEN}` })
  })

  it('로그아웃은 Bearer 헤더로 고정 경로에 POST하고 204를 성공으로 돌려준다', async () => {
    const fetchMock = stubFetch(async () => new Response(null, { status: 204 }))
    expect(await logoutAdmin(TOKEN)).toEqual({ ok: true, body: undefined })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/auth/logout`)
    expect(init).toMatchObject({ method: 'POST', headers: { authorization: `Bearer ${TOKEN}` } })
  })
})

function stubFetch(respond: Respond) {
  const fetchMock = vi.fn<typeof fetch>(respond)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
