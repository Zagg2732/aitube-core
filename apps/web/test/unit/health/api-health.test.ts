import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { fetchApiHealth } from '../../../src/features/health/api/api-health'

const HEALTH = {
  status: 'ok',
  bootId: '3f2b9c1e-8a4d-4c6e-9b1a-2d7e5f0c4a11',
  startedAt: '2026-12-04T00:00:00.000Z',
}
const FAKE_BASE_URL = 'http://api.test'

const servers: Server[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeServer))
})

describe('API 헬스 조회 — 정상 응답', () => {
  it('실제 HTTP 서버의 GET /health 200 응답에서 status·bootId·startedAt을 반환한다', async () => {
    let requestedPath = ''
    const baseUrl = await startServer((request, response) => {
      requestedPath = request.url ?? ''
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(HEALTH))
    })

    const result = await fetchApiHealth({ baseUrl })

    expect(requestedPath).toBe('/health')
    expect(result).toEqual({ ok: true, url: `${baseUrl}/health`, health: HEALTH })
  })

  it('캐시 없이(no-store) 제한 시간 신호를 붙여 조회하고 응답의 추가 필드는 버린다', async () => {
    let init: RequestInit | undefined
    const result = await fetchApiHealth({
      baseUrl: FAKE_BASE_URL,
      fetchImpl: async (_input, requestInit) => {
        init = requestInit
        return Response.json({ ...HEALTH, extra: 'ignored' })
      },
    })

    expect(init?.cache).toBe('no-store')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(result).toEqual({ ok: true, url: `${FAKE_BASE_URL}/health`, health: HEALTH })
  })
})

describe('API 헬스 조회 — 연결 실패와 타임아웃', () => {
  it('API 서버가 꺼져 있으면 연결 불가(unreachable) 결과를 반환한다', async () => {
    const baseUrl = await startServer(() => {})
    await closeServer(servers.pop() as Server)

    expect(await fetchApiHealth({ baseUrl })).toMatchObject({ ok: false, reason: 'unreachable' })
  })

  it('API_BASE_URL이 URL 형식이 아니면 예외 없이 연결 불가 결과를 반환한다', async () => {
    expect(await fetchApiHealth({ baseUrl: 'not a url' })).toMatchObject({
      ok: false,
      reason: 'unreachable',
    })
  })

  it.each([
    ['연결 실패', 'http://user:s3cret@internal-api.local:1'],
    ['URL 형식 오류', 'not a url user:s3cret'],
  ])(
    '%s 결과에는 API_BASE_URL 원본(자격 증명·내부 호스트)을 담지 않는다',
    async (_label, baseUrl) => {
      const result = await fetchApiHealth({ baseUrl, timeoutMs: 200 })
      const serialized = JSON.stringify(result)

      expect(result).not.toHaveProperty('url')
      expect(serialized).not.toContain('s3cret')
      expect(serialized).not.toContain('internal-api.local')
    },
  )

  it('API가 제한 시간 안에 응답하지 않으면 타임아웃(timeout) 결과를 반환한다', async () => {
    // 응답하지 않고 연결을 붙잡아 둔다
    const baseUrl = await startServer(() => {})

    expect(await fetchApiHealth({ baseUrl, timeoutMs: 100 })).toMatchObject({
      ok: false,
      reason: 'timeout',
    })
  })
})

describe('API 헬스 조회 — 비정상 상태코드와 형식', () => {
  it('2xx가 아닌 상태코드면 상태코드를 담은 bad-status 결과를 반환한다', async () => {
    const result = await fetchApiHealth({
      baseUrl: FAKE_BASE_URL,
      fetchImpl: async () => Response.json(HEALTH, { status: 503 }),
    })

    expect(result).toEqual({
      ok: false,
      reason: 'bad-status',
      message: 'API가 비정상 상태코드 503를 반환했습니다.',
    })
  })

  it('JSON이 아닌 본문이면 invalid-body 결과를 반환한다', async () => {
    const result = await fetchApiHealth({
      baseUrl: FAKE_BASE_URL,
      fetchImpl: async () => new Response('<html>oops</html>', { status: 200 }),
    })

    expect(result).toMatchObject({ ok: false, reason: 'invalid-body' })
  })

  it.each([
    ['status가 ok가 아닌 경우', { ...HEALTH, status: 'down' }],
    ['bootId가 없는 경우', { status: 'ok', startedAt: HEALTH.startedAt }],
    ['bootId가 UUID 형식이 아닌 경우', { ...HEALTH, bootId: 'boot-1234' }],
    [
      'startedAt이 ISO 8601 형식이 아닌 경우',
      { ...HEALTH, startedAt: 'Fri, 04 Dec 2026 00:00:00 GMT' },
    ],
    ['본문이 null인 경우', null],
  ])('%s invalid-body 결과를 반환한다', async (_label, body) => {
    const result = await fetchApiHealth({
      baseUrl: FAKE_BASE_URL,
      fetchImpl: async () => Response.json(body),
    })

    expect(result).toMatchObject({ ok: false, reason: 'invalid-body' })
  })
})

async function startServer(listener: RequestListener): Promise<string> {
  const server = createServer(listener)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return `http://127.0.0.1:${port}`
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })
}
