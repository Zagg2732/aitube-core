// HTTP 요청 완료 로그 미들웨어 단위 시험: 상태 코드별 로그 수준, 경로 추출(쿼리·호스트·사용자 정보 제거), 헤더·본문·IP 미노출.
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import {
  createRequestLogMiddleware,
  extractRequestPath,
  type LoggedHttpResponse,
  type RequestLogger,
} from '../../../src/common/http/request-log.middleware.js'

type LogLevel = keyof RequestLogger

class FakeResponse extends EventEmitter implements LoggedHttpResponse {
  statusCode = 200
}

describe('HTTP 요청 로그 미들웨어(createRequestLogMiddleware)', () => {
  it.each<[number, LogLevel]>([
    [200, 'log'],
    [302, 'log'],
    [400, 'warn'],
    [499, 'warn'],
    [500, 'error'],
  ])('응답 상태 %i는 finish 시점에 %s 수준으로 한 줄을 남긴다', (statusCode, expectedLevel) => {
    const logger = createFakeLogger()
    const ticks = [100, 103.4]
    let tickIndex = 0
    const middleware = createRequestLogMiddleware(logger, () => {
      const value = ticks[tickIndex] ?? 103.4
      tickIndex += 1
      return value
    })
    const response = new FakeResponse()
    const next = vi.fn()

    middleware({ method: 'POST', originalUrl: '/admin/pipeline/jobs/abc/rerun' }, response, next)
    expect(next).toHaveBeenCalledOnce()
    // 응답이 끝나기 전에는 로그를 남기지 않는다
    expect(logger.log).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()

    response.statusCode = statusCode
    response.emit('finish')

    expect(logger[expectedLevel]).toHaveBeenCalledTimes(1)
    const logged = logger[expectedLevel].mock.calls[0][0]
    expect(logged).toContain('POST')
    expect(logged).toContain('/admin/pipeline/jobs/abc/rerun')
    expect(logged).toContain(String(statusCode))
    for (const level of ['log', 'warn', 'error'] as const) {
      if (level !== expectedLevel) expect(logger[level]).not.toHaveBeenCalled()
    }
  })

  it('절대 URL의 호스트·사용자 정보·쿼리와 Authorization·Cookie 헤더, 요청 본문, IP는 로그에 남기지 않는다', () => {
    const logger = createFakeLogger()
    const ticks = [10, 15]
    let tickIndex = 0
    const middleware = createRequestLogMiddleware(logger, () => ticks[tickIndex++] ?? 15)
    const response = new FakeResponse()
    const request = {
      method: 'GET',
      originalUrl:
        'http://synth-user:synth-pw@198.51.100.10:8080/admin/pipeline/jobs?status=failed&token=synth-query-secret',
      headers: {
        authorization: 'Bearer synth-bearer-token',
        cookie: 'aitube_session=synth-cookie-secret',
      },
      body: { secret: 'synth-body-secret' },
      ip: '198.51.100.10',
    }

    middleware(request, response, vi.fn())
    response.statusCode = 401
    response.emit('finish')

    expect(logger.warn).toHaveBeenCalledTimes(1)
    const logged = logger.warn.mock.calls[0][0]
    expect(logged).toContain('GET')
    expect(logged).toContain('/admin/pipeline/jobs')
    expect(logged).toContain('401')
    for (const secret of [
      'synth-user',
      'synth-pw',
      '198.51.100.10',
      'status=failed',
      'synth-query-secret',
      'synth-bearer-token',
      'synth-cookie-secret',
      'synth-body-secret',
    ]) {
      expect(logged).not.toContain(secret)
    }
  })
})

describe('요청 경로 추출(extractRequestPath)', () => {
  it.each<[string, string]>([
    ['/health', '/health'],
    ['/admin/pipeline/jobs?status=all', '/admin/pipeline/jobs'],
    ['//health', '//health'],
    ['/admin/../health', '/admin/../health'],
    ['http://synth-user:synth-pw@198.51.100.10:8080/health?token=secret', '/health'],
  ])('%j에서 경로 %j만 돌려준다', (raw, expected) => {
    expect(extractRequestPath(raw)).toBe(expected)
  })
})

function createFakeLogger() {
  return {
    log: vi.fn<(message: string) => void>(),
    warn: vi.fn<(message: string) => void>(),
    error: vi.fn<(message: string) => void>(),
  }
}
