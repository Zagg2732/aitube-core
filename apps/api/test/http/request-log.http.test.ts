// HTTP 요청 로그 배선 테스트. 실제 AppModule에 main.ts의 configureHttpApp(요청 로그 + 본문 파서)을 적용하고
// 임시 루프백 포트로 띄워 정상 200(log), 없는 경로 404·가드 401·본문 파서 413(warn)이 각각 한 줄로 남는지 확인한다.
import { Logger, type LoggerService } from '@nestjs/common'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { configureHttpApp } from '../../src/main.js'

interface CapturedEntry {
  level: 'log' | 'warn' | 'error'
  message: string
}

const REQUEST_LOG_CONTEXT = 'HttpRequest'

const entries: CapturedEntry[] = []
const captureLogger: LoggerService = {
  log: (message: unknown, context?: string) => record('log', message, context),
  warn: (message: unknown, context?: string) => record('warn', message, context),
  error: (message: unknown, context?: string) => record('error', message, context),
}

let app: NestExpressApplication
let baseUrl: string

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: captureLogger })
  configureHttpApp(app)
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  entries.length = 0
})

afterAll(async () => {
  await app.close()
  Logger.overrideLogger(['log', 'error', 'warn'])
})

describe('HTTP 요청 로그(configureHttpApp)', () => {
  it('정상 요청(200)은 log 한 줄을 남긴다', async () => {
    const response = await fetch(new URL('/health', baseUrl))

    expect(response.status).toBe(200)
    expect(entries).toHaveLength(1)
    expectRequestLog(entries[0], 'log', 'GET', '/health', 200)
  })

  it('라우트가 없는 404는 warn 한 줄을 남긴다', async () => {
    const response = await fetch(new URL('/admin/pipeline/jobs/no-such-job/missing', baseUrl), {
      method: 'POST',
    })

    expect(response.status).toBe(404)
    expect(entries).toHaveLength(1)
    expectRequestLog(entries[0], 'warn', 'POST', '/admin/pipeline/jobs/no-such-job/missing', 404)
  })

  it('가드 401과 본문 파서 413도 warn 한 줄로 남긴다', async () => {
    const unauthorized = await fetch(new URL('/admin/pipeline/jobs', baseUrl))
    expect(unauthorized.status).toBe(401)

    const tooLarge = await fetch(
      new URL('/internal/jobs/transcribe-Synth_vid-1-large-v3/claim', baseUrl),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${'A'.repeat(43)}`,
        },
        body: JSON.stringify({ generation: 1, pad: 'a'.repeat(1024 * 1024) }),
      },
    )
    expect(tooLarge.status).toBe(413)

    expect(entries).toHaveLength(2)
    expectRequestLog(entries[0], 'warn', 'GET', '/admin/pipeline/jobs', 401)
    expectRequestLog(
      entries[1],
      'warn',
      'POST',
      '/internal/jobs/transcribe-Synth_vid-1-large-v3/claim',
      413,
    )
  })
})

function record(level: CapturedEntry['level'], message: unknown, context?: string): void {
  if (context === REQUEST_LOG_CONTEXT) {
    entries.push({ level, message: String(message) })
  }
}

function expectRequestLog(
  entry: CapturedEntry,
  level: CapturedEntry['level'],
  method: string,
  requestPath: string,
  statusCode: number,
): void {
  expect(entry.level).toBe(level)
  expect(entry.message).toContain(method)
  expect(entry.message).toContain(requestPath)
  expect(entry.message).toContain(String(statusCode))
}
