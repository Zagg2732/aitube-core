import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestPublicApi, sendPublicApi } from '../../../src/lib/public-api-client'

type Respond = () => Promise<Response>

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

const BASE_URL = 'http://api.test'

afterEach(() => {
  logLines.length = 0
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('공개 전송 클라이언트(requestPublicApi) — 요청', () => {
  it.each([
    ['없으면', undefined, 'http://127.0.0.1:3001/health'],
    ['공백뿐이면', '  ', 'http://127.0.0.1:3001/health'],
    ['있으면', ' http://api.internal:4000 ', 'http://api.internal:4000/health'],
  ])('API_BASE_URL이 %s 그에 맞는 기준 주소로 보낸다', async (_label, value, expected) => {
    vi.stubEnv('API_BASE_URL', value)
    const fetchMock = stubFetch(async () => Response.json({}))
    await requestPublicApi({ path: '/health' })
    expect(String(fetchMock.mock.calls[0][0])).toBe(expected)
  })

  it('본문은 JSON으로 보내고 성공 응답 본문을 그대로 돌려준다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const fetchMock = stubFetch(async () => Response.json({ 항목: '합성' }))
    expect(
      await requestPublicApi({ path: '/x', method: 'POST', body: { a: 1 }, cache: 'no-store' }),
    ).toEqual({ ok: true, body: { 항목: '합성' } })
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      cache: 'no-store',
    })
  })

  it('본문 없는 호출(sendPublicApi)만 204를 본문 없는 성공으로 돌려주고, JSON 호출의 빈 본문은 http 실패다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    stubFetch(async () => new Response(null, { status: 204 }))
    expect(await sendPublicApi({ path: '/x', method: 'POST' })).toEqual({
      ok: true,
      body: undefined,
    })
    expect(await requestPublicApi({ path: '/x', method: 'POST' })).toMatchObject({
      ok: false,
      failure: 'http',
      status: 204,
    })
  })
})

describe('공개 전송 클라이언트(requestPublicApi) — 공통 실패', () => {
  it('연결 실패는 unreachable이고, 엔드포인트 문구가 있으면 그 문구를 쓴다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    stubFetch(() => Promise.reject(new TypeError('fetch failed')))
    expect(await requestPublicApi({ path: '/x' })).toEqual({
      ok: false,
      failure: 'unreachable',
      message: 'API에 연결할 수 없습니다.',
    })
    expect(await requestPublicApi({ path: '/x' }, { unreachable: '합성 연결 안내' })).toEqual({
      ok: false,
      failure: 'unreachable',
      message: '합성 연결 안내',
    })
  })

  it('2xx가 아니면 상태를 담은 http 실패이고, 엔드포인트 표에 있는 상태만 그 문구를 쓴다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    stubFetch(async () => new Response('합성 내부 오류', { status: 503 }))
    expect(await requestPublicApi({ path: '/x' })).toEqual({
      ok: false,
      failure: 'http',
      status: 503,
      message: 'API가 오류 상태코드(503)를 반환했습니다.',
    })
    stubFetch(async () => new Response('합성 내부 오류', { status: 404 }))
    expect(await requestPublicApi({ path: '/x' }, { byStatus: { 404: '합성 없음' } })).toEqual({
      ok: false,
      failure: 'http',
      status: 404,
      message: '합성 없음',
    })
  })

  it('성공 상태의 JSON이 아닌 본문은 http 실패이고, 따로 정하지 않으면 결과를 모르는 실패라 연결 안내를 쓴다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    stubFetch(async () => new Response('<html>합성</html>'))
    expect(await requestPublicApi({ path: '/x' }, { unreachable: '합성 연결 안내' })).toEqual({
      ok: false,
      failure: 'http',
      status: 200,
      message: '합성 연결 안내',
    })
  })

  it.each([
    [
      'byStatus에 없는 오류 상태',
      BASE_URL,
      () => Promise.resolve(new Response('', { status: 500 })),
      '상태 500',
    ],
    [
      '시간 초과',
      BASE_URL,
      () => Promise.reject(new DOMException('합성', 'TimeoutError')),
      '시간 초과',
    ],
    ['API_BASE_URL 형식 오류', 'not a url', () => Promise.resolve(Response.json({})), '주소 오류'],
    ['비-JSON 본문', BASE_URL, () => Promise.resolve(new Response('<html>')), 'JSON 아님'],
  ])('%s는 엔드포인트가 정한 안내를 쓴다', async (_label, baseUrl, respond, message) => {
    vi.stubEnv('API_BASE_URL', baseUrl)
    stubFetch(respond)
    const result = await requestPublicApi(
      { path: '/x' },
      {
        otherStatus: (status) => `상태 ${status}`,
        timeout: '시간 초과',
        invalidBaseUrl: '주소 오류',
        invalidJson: 'JSON 아님',
      },
    )
    expect(result).toMatchObject({ ok: false, message })
  })

  it.each([
    ['연결 실패', 'http://user:s3cret@internal-api.local:1'],
    ['URL 형식 오류', 'not a url user:s3cret'],
  ])(
    '%s 결과에는 API_BASE_URL 원본(자격 증명·내부 호스트)을 담지 않는다',
    async (_label, baseUrl) => {
      vi.stubEnv('API_BASE_URL', baseUrl)
      stubFetch(() => Promise.reject(new TypeError('fetch failed')))
      const serialized = JSON.stringify(await requestPublicApi({ path: '/health' }))
      expect(serialized).toContain('unreachable')
      expect(serialized).not.toContain('s3cret')
      expect(serialized).not.toContain('internal-api.local')
    },
  )
})

describe('공개 전송 클라이언트 — 실패 로그', () => {
  it('연결 실패는 쿼리 없는 경로와 error.type만 담은 error 한 줄이다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    stubFetch(() => Promise.reject(new TypeError('fetch failed')))
    await requestPublicApi({ path: '/videos?q=합성검색', method: 'GET' })
    expect(logLines).toHaveLength(1)
    expect(logLines[0]).not.toContain('합성검색')
    expect(logLines[0]).not.toContain('api.test')
    const record = JSON.parse(logLines[0]) as Record<string, unknown>
    expect(record).toMatchObject({
      level: 'error',
      'http.request.method': 'GET',
      'url.path': '/videos',
      'error.type': 'unreachable',
    })
    expect(record).not.toHaveProperty('http.response.status_code')
  })

  it('상태를 받은 뒤 본문 읽기가 시간 초과로 끊기면 그 상태를 함께 남긴다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const body = new ReadableStream({
      start: (controller) => controller.error(new DOMException('합성', 'TimeoutError')),
    })
    stubFetch(async () => new Response(body, { status: 200 }))
    await requestPublicApi({ path: '/videos' })
    expect(logLines).toHaveLength(1)
    expect(JSON.parse(logLines[0])).toMatchObject({
      'url.path': '/videos',
      'http.response.status_code': 200,
      'error.type': 'timeout',
    })
  })

  it('5xx는 상태 코드를 담은 error 한 줄이고, 404는 남기지 않는다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    stubFetch(async () => new Response('합성 내부 오류', { status: 503 }))
    await sendPublicApi({ path: '/admin/x?page=2', method: 'POST' })
    expect(logLines).toHaveLength(1)
    expect(JSON.parse(logLines[0])).toMatchObject({
      level: 'error',
      'http.request.method': 'POST',
      'url.path': '/admin/x',
      'http.response.status_code': 503,
      'error.type': 'http',
    })

    logLines.length = 0
    stubFetch(async () => new Response('합성 없음', { status: 404 }))
    await requestPublicApi({ path: '/videos/v1' })
    expect(logLines).toEqual([])
  })
})

function stubFetch(respond: Respond) {
  const fetchMock = vi.fn<typeof fetch>(respond)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
