import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_API_BASE_URL,
  fetchApiHealth,
  resolveApiBaseUrl,
} from '../../../src/features/health/api/api-health'

const HEALTH = {
  status: 'ok',
  bootId: '3f2b9c1e-8a4d-4c6e-9b1a-2d7e5f0c4a11',
  startedAt: '2026-12-04T00:00:00.000Z',
}

const servers: Server[] = []

async function startServer(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(handler)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return `http://127.0.0.1:${port}`
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections()
          server.close(() => resolve())
        }),
    ),
  )
})

describe('API 기본 주소 결정', () => {
  it('API_BASE_URL이 없거나 비어 있으면 기본값 http://127.0.0.1:3001을 사용한다', () => {
    expect(resolveApiBaseUrl({})).toBe(DEFAULT_API_BASE_URL)
    expect(resolveApiBaseUrl({ API_BASE_URL: '  ' })).toBe('http://127.0.0.1:3001')
  })

  it('API_BASE_URL 환경변수가 있으면 그 값을 사용한다', () => {
    expect(resolveApiBaseUrl({ API_BASE_URL: 'http://api.internal:4000' })).toBe(
      'http://api.internal:4000',
    )
  })
})

describe('API 헬스 조회 — 정상 응답', () => {
  it('실제 HTTP 서버의 GET /health 200 응답에서 status·bootId·startedAt을 반환한다', async () => {
    let requestedPath = ''
    const baseUrl = await startServer((req, res) => {
      requestedPath = req.url ?? ''
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(HEALTH))
    })

    const result = await fetchApiHealth({ baseUrl })

    expect(requestedPath).toBe('/health')
    expect(result).toEqual({ ok: true, url: `${baseUrl}/health`, health: HEALTH })
  })

  it('캐시 없이(no-store) 조회하고 응답의 추가 필드는 버린다', async () => {
    let init: RequestInit | undefined
    const result = await fetchApiHealth({
      baseUrl: 'http://api.test',
      fetchImpl: async (_input, requestInit) => {
        init = requestInit
        return jsonResponse({ ...HEALTH, extra: 'ignored' })
      },
    })

    expect(init?.cache).toBe('no-store')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(result).toEqual({ ok: true, url: 'http://api.test/health', health: HEALTH })
  })
})

describe('API 헬스 조회 — 연결 실패와 타임아웃', () => {
  it('API 서버가 꺼져 있으면 연결 불가(unreachable) 결과를 반환한다', async () => {
    const baseUrl = await startServer(() => {})
    const server = servers.pop() as Server
    await new Promise<void>((resolve) => server.close(() => resolve()))

    const result = await fetchApiHealth({ baseUrl })

    expect(result.ok).toBe(false)
    expect(result).toMatchObject({ reason: 'unreachable' })
  })

  it('API_BASE_URL이 URL 형식이 아니면 예외 없이 연결 불가 결과를 반환한다', async () => {
    const result = await fetchApiHealth({ baseUrl: 'not a url' })

    expect(result).toMatchObject({ ok: false, reason: 'unreachable' })
  })

  it('실패 결과에는 API_BASE_URL 원본(자격 증명·내부 호스트)을 담지 않는다', async () => {
    const secretBaseUrls = ['http://user:s3cret@internal-api.local:1', 'not a url user:s3cret']

    for (const baseUrl of secretBaseUrls) {
      const result = await fetchApiHealth({ baseUrl, timeoutMs: 200 })
      const serialized = JSON.stringify(result)

      expect(result.ok).toBe(false)
      expect(result).not.toHaveProperty('url')
      expect(serialized).not.toContain('s3cret')
      expect(serialized).not.toContain('internal-api.local')
    }
  })

  it('API가 제한 시간 안에 응답하지 않으면 타임아웃(timeout) 결과를 반환한다', async () => {
    const baseUrl = await startServer(() => {
      // 응답하지 않고 연결을 붙잡아 둔다.
    })

    const startedAt = Date.now()
    const result = await fetchApiHealth({ baseUrl, timeoutMs: 100 })

    expect(result).toMatchObject({ ok: false, reason: 'timeout' })
    expect(Date.now() - startedAt).toBeLessThan(2000)
  })
})

describe('API 헬스 조회 — 비정상 상태코드와 형식', () => {
  it.each([404, 500, 503])('상태코드 %i이면 bad-status 결과를 반환한다', async (status) => {
    const result = await fetchApiHealth({
      baseUrl: 'http://api.test',
      fetchImpl: async () => jsonResponse(HEALTH, status),
    })

    expect(result).toMatchObject({ ok: false, reason: 'bad-status' })
    expect(result.ok ? '' : result.message).toContain(String(status))
  })

  it('JSON이 아닌 본문이면 invalid-body 결과를 반환한다', async () => {
    const result = await fetchApiHealth({
      baseUrl: 'http://api.test',
      fetchImpl: async () => new Response('<html>oops</html>', { status: 200 }),
    })

    expect(result).toMatchObject({ ok: false, reason: 'invalid-body' })
  })

  it.each([
    ['status가 ok가 아닌 경우', { ...HEALTH, status: 'down' }],
    ['bootId가 없는 경우', { status: 'ok', startedAt: HEALTH.startedAt }],
    ['bootId가 빈 문자열인 경우', { ...HEALTH, bootId: '' }],
    ['bootId가 UUID 형식이 아닌 경우', { ...HEALTH, bootId: 'boot-1234' }],
    [
      'bootId가 UUID v4가 아닌 버전(v1)인 경우',
      { ...HEALTH, bootId: '3f2b9c1e-8a4d-1c6e-9b1a-2d7e5f0c4a11' },
    ],
    [
      'bootId의 variant 자리가 잘못된 경우',
      { ...HEALTH, bootId: '3f2b9c1e-8a4d-4c6e-cb1a-2d7e5f0c4a11' },
    ],
    ['bootId가 대문자 UUID인 경우', { ...HEALTH, bootId: HEALTH.bootId.toUpperCase() }],
    ['bootId 앞뒤에 공백이 있는 경우', { ...HEALTH, bootId: ` ${HEALTH.bootId} ` }],
    ['bootId가 문자열이 아닌 경우', { ...HEALTH, bootId: 1234 }],
    ['startedAt이 날짜가 아닌 경우', { ...HEALTH, startedAt: 'yesterday' }],
    ['startedAt에 UTC(Z) 표기가 없는 경우', { ...HEALTH, startedAt: '2026-12-04T00:00:00.000' }],
    [
      'startedAt이 다른 시간대 오프셋인 경우',
      { ...HEALTH, startedAt: '2026-12-04T09:00:00.000+09:00' },
    ],
    ['startedAt에 밀리초가 없는 경우', { ...HEALTH, startedAt: '2026-12-04T00:00:00Z' }],
    ['startedAt이 날짜만 있는 경우', { ...HEALTH, startedAt: '2026-12-04' }],
    ['startedAt이 존재하지 않는 날짜인 경우', { ...HEALTH, startedAt: '2026-02-30T00:00:00.000Z' }],
    ['startedAt이 RFC 2822 형식인 경우', { ...HEALTH, startedAt: 'Fri, 04 Dec 2026 00:00:00 GMT' }],
    ['startedAt이 숫자 타임스탬프인 경우', { ...HEALTH, startedAt: 1796342400000 }],
    ['본문이 배열인 경우', [HEALTH]],
    ['본문이 null인 경우', null],
  ])('%s invalid-body 결과를 반환한다', async (_label, body) => {
    const result = await fetchApiHealth({
      baseUrl: 'http://api.test',
      fetchImpl: async () => jsonResponse(body),
    })

    expect(result).toMatchObject({ ok: false, reason: 'invalid-body' })
  })
})
