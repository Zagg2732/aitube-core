import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestAdminApi } from '../../../src/lib/admin-api-client'

const TOKEN = 'synthetic-session-token-0001'

const logLines = vi.hoisted((): string[] => [])

vi.mock('../../../src/lib/server-logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/lib/server-logger')>()
  return {
    ...original,
    serverLogger: original.createServerLogger({
      write: (line: string) => void logLines.push(line),
    }),
  }
})

afterEach(() => {
  logLines.length = 0
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('관리자 전송 클라이언트(requestAdminApi)', () => {
  it('세션 토큰을 Bearer로 붙이고 캐시 없이 보낸다', async () => {
    vi.stubEnv('API_BASE_URL', 'http://api.test')
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}))
    vi.stubGlobal('fetch', fetchMock)
    expect(await requestAdminApi(TOKEN, { path: '/admin/x' })).toEqual({ ok: true, body: {} })
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://api.test/admin/x')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      headers: { authorization: `Bearer ${TOKEN}` },
      cache: 'no-store',
    })
  })

  it('401은 엔드포인트 표와 무관하게 토큰 없는 로그인 필요(unauthorized) 결과다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response(TOKEN, { status: 401 })),
    )
    const result = await requestAdminApi(TOKEN, { path: '/admin/x' }, { byStatus: { 401: '합성' } })
    expect(result).toEqual({
      ok: false,
      failure: 'unauthorized',
      message: '관리자 로그인이 필요합니다.',
    })
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })

  it('실패 로그에는 Bearer 토큰을 싣지 않는다', async () => {
    vi.stubEnv('API_BASE_URL', 'http://api.test')
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response(TOKEN, { status: 500 })),
    )
    await requestAdminApi(TOKEN, { path: '/admin/x' })
    expect(logLines).toHaveLength(1)
    expect(logLines[0]).not.toContain(TOKEN)
  })
})
