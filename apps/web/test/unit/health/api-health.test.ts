import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchApiHealth } from '../../../src/features/health/api/api-health'

const BASE_URL = 'http://api.test'
const HEALTH = {
  status: 'ok',
  bootId: '3f2b9c1e-8a4d-4c6e-9b1a-2d7e5f0c4a11',
  startedAt: '2026-12-04T00:00:00.000Z',
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('API 헬스 조회(fetchApiHealth)', () => {
  it('GET /health를 캐시 없이 제한 시간 신호를 붙여 조회하고 본문을 돌려준다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(HEALTH))
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchApiHealth()).toEqual({ ok: true, body: HEALTH })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/health`)
    expect(init?.cache).toBe('no-store')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([
    [
      '연결 실패',
      BASE_URL,
      () => Promise.reject(new TypeError('fetch failed')),
      'API 서버에 연결할 수 없습니다.',
    ],
    [
      '시간 초과',
      BASE_URL,
      () => Promise.reject(new DOMException('합성 시간 초과', 'TimeoutError')),
      'API 응답이 2000ms 안에 오지 않았습니다.',
    ],
    [
      'API_BASE_URL 형식 오류',
      'not a url',
      () => Promise.resolve(Response.json(HEALTH)),
      'API_BASE_URL 설정이 올바른 URL이 아닙니다.',
    ],
    [
      '비-2xx',
      BASE_URL,
      () => Promise.resolve(new Response('{}', { status: 503 })),
      'API가 비정상 상태코드 503를 반환했습니다.',
    ],
  ])(
    '%s는 운영자가 원인을 알 수 있는 헬스 안내를 돌려준다',
    async (_label, baseUrl, respond, message) => {
      vi.stubEnv('API_BASE_URL', baseUrl)
      vi.stubGlobal('fetch', vi.fn<typeof fetch>(respond))
      expect(await fetchApiHealth()).toMatchObject({ ok: false, message })
    },
  )
})
