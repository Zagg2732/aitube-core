// 생존 신호(LivenessService·LivenessPingClient): 기동 직후·주기 호출, 설정 없음 → 호출 없음, 실패 → 예외 없이 계속·로그 한 번,
// 호출이 겹치지 않음, 종료 시 타이머 정리. 클라이언트는 로컬 가짜 대상(listen(0, '127.0.0.1'))으로 결과를 확인한다.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Logger } from '@nestjs/common'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerConfig } from '../../../src/common/config/worker-config.js'
import {
  LivenessPingClient,
  type LivenessPingResult,
} from '../../../src/modules/liveness/client/liveness-ping.client.js'
import { LivenessService } from '../../../src/modules/liveness/liveness.service.js'

type Ping = LivenessPingClient['ping']

const URL_SECRET = 'https://hb.synth.example/ping/secret-token'
const INTERVAL_MS = 60_000

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('LivenessService', () => {
  it('기동 직후 한 번, 그 뒤 간격마다 호출하고 종료하면 타이머를 남기지 않는다', async () => {
    const ping = vi.fn<Ping>(async () => ({ ok: true }))
    const service = createService(URL_SECRET, ping)

    service.onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(0)
    expect(ping).toHaveBeenCalledTimes(1)
    expect(ping.mock.calls[0]?.[0]).toBe(URL_SECRET)
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2)
    expect(ping).toHaveBeenCalledTimes(3)

    service.onApplicationShutdown()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3)
    expect(ping).toHaveBeenCalledTimes(3)
  })

  it('주소가 없으면 호출하지 않는다', async () => {
    const ping = vi.fn<Ping>(async () => ({ ok: true }))
    createService(null, ping).onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3)
    expect(ping).not.toHaveBeenCalled()
  })

  it('실패해도 예외 없이 계속 호출하고, 경고는 주소 없이 연속 실패의 처음 한 번만 남긴다', async () => {
    const ping = vi.fn<Ping>(async () => ({ ok: false, cause: 'status', status: 503 }))
    const service = createService(URL_SECRET, ping)

    service.onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2)
    expect(ping).toHaveBeenCalledTimes(3)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('HTTP 503')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-token')
    service.onApplicationShutdown()
  })

  it('앞 호출이 끝나지 않으면 다음 호출을 시작하지 않는다', async () => {
    const ping = vi.fn<Ping>(() => new Promise<LivenessPingResult>(() => {}))
    const service = createService(URL_SECRET, ping)

    service.onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3)
    expect(ping).toHaveBeenCalledTimes(1)
    service.onApplicationShutdown()
  })
})

describe('LivenessPingClient', () => {
  let server: Server
  let base: string

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/hang') return
      response.statusCode = request.url === '/ok' ? 200 : 503
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })

  it('2xx는 성공, 그 밖의 상태는 status, 시간 초과는 timeout이고 예외를 던지지 않는다', async () => {
    vi.useRealTimers()
    const client = new LivenessPingClient()
    const stop = new AbortController().signal
    expect(await client.ping(`${base}/ok`, 1000, stop)).toEqual({ ok: true })
    expect(await client.ping(`${base}/down`, 1000, stop)).toEqual({
      ok: false,
      cause: 'status',
      status: 503,
    })
    expect(await client.ping(`${base}/hang`, 100, stop)).toEqual({ ok: false, cause: 'timeout' })
  })
})

function createService(url: string | null, ping: Ping): LivenessService {
  const config = { liveness: { url, intervalMs: INTERVAL_MS, timeoutMs: 10_000 } } as WorkerConfig
  return new LivenessService(config, { ping } as LivenessPingClient)
}
