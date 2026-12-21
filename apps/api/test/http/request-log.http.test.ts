// HTTP 접근 로그 배선 테스트. 실제 AppModule에 main.ts와 같은 pino 로거 설치와 configureHttpApp(접근 로그 + 본문 파서)을 적용하고
// 임시 루프백 포트로 띄운다. 루트 pino 로거만 출력을 모으는 대상으로 바꿔, 정상 200(info), 없는 경로 404·가드 401·본문 파서 413(warn),
// 5xx(error)이 응답마다 정확히 한 줄인지와 허용 목록 필드·request.id만 싣는지 확인한다.
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { Logger } from 'nestjs-pino'
import type { DestinationStream } from 'pino'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { API_SERVICE_NAME, createAppLogger } from '../../src/common/logging/log-format.js'
import { APP_LOGGER } from '../../src/common/logging/logging.module.js'
import { configureHttpApp } from '../../src/main.js'

type LogRecord = Record<string, unknown>

const ACCESS_LOG_KEYS = [
  'http.request.method',
  'url.path',
  'http.response.status_code',
  'http.server.request.duration',
]
const SYNTH_BEARER = `Bearer synth${'A'.repeat(38)}`
const SYNTH_QUERY_SECRET = 'synth-query-secret'

const output: string[] = []
const destination: DestinationStream = {
  write: (line: string) => {
    output.push(line)
  },
}

let app: NestExpressApplication
let baseUrl: string

beforeAll(async () => {
  // 5xx 사례용: 닿지 않는 DB(사용자 DB 미사용)
  vi.stubEnv('DATABASE_URL', 'postgres://synth:synth@127.0.0.1:1/aitube')
  vi.stubEnv('MONGODB_URI', 'mongodb://synth:synth@127.0.0.1:1/aitube')
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_LOGGER)
    .useValue(createAppLogger(API_SERVICE_NAME, destination))
    .compile()
  app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true })
  app.useLogger(app.get(Logger))
  configureHttpApp(app)
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(() => {
  output.length = 0
})

afterAll(async () => {
  await app.close()
  vi.unstubAllEnvs()
})

describe('HTTP 접근 로그(configureHttpApp)', () => {
  it('정상 요청(200)은 info 한 줄이고 허용 목록 필드·request.id만 실으며 쿼리와 Authorization 값이 없다', async () => {
    const response = await fetch(new URL(`/health?token=${SYNTH_QUERY_SECRET}`, baseUrl), {
      headers: { authorization: SYNTH_BEARER, cookie: 'aitube_session=synth-cookie-secret' },
    })

    expect(response.status).toBe(200)
    const [line] = expectSingleAccessLog('info', 'GET', '/health', 200)
    expect(Object.keys(line).sort()).toEqual(
      ['level', 'time', 'service.name', 'request.id', 'msg', ...ACCESS_LOG_KEYS].sort(),
    )
    const raw = output.join('')
    for (const secret of [SYNTH_QUERY_SECRET, SYNTH_BEARER, 'synth-cookie-secret', '127.0.0.1']) {
      expect(raw).not.toContain(secret)
    }
  })

  it('라우트가 없는 404는 warn 한 줄을 남긴다', async () => {
    const response = await fetch(new URL('/admin/pipeline/jobs/no-such-job/missing', baseUrl), {
      method: 'POST',
    })

    expect(response.status).toBe(404)
    expectSingleAccessLog('warn', 'POST', '/admin/pipeline/jobs/no-such-job/missing', 404)
  })

  it('가드 401은 warn 한 줄을 남긴다', async () => {
    const response = await fetch(new URL('/admin/pipeline/jobs', baseUrl))

    expect(response.status).toBe(401)
    expectSingleAccessLog('warn', 'GET', '/admin/pipeline/jobs', 401)
  })

  it('본문 파서 413도 본문 파서보다 앞선 접근 로그가 warn 한 줄로 남긴다', async () => {
    const response = await fetch(
      new URL('/internal/jobs/transcribe-Synth_vid-1-large-v3/claim', baseUrl),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: SYNTH_BEARER },
        body: JSON.stringify({ generation: 1, pad: 'a'.repeat(1024 * 1024) }),
      },
    )

    expect(response.status).toBe(413)
    expectSingleAccessLog(
      'warn',
      'POST',
      '/internal/jobs/transcribe-Synth_vid-1-large-v3/claim',
      413,
    )
  })

  it('5xx는 error 한 줄이고, 요청 중 남긴 앱 로그에도 같은 request.id가 붙는다', async () => {
    const response = await fetch(new URL('/public/videos', baseUrl))

    expect(response.status).toBe(500)
    const [accessLine] = expectSingleAccessLog('error', 'GET', '/public/videos', 500)
    const appLines = parseOutput().filter((record) => !('url.path' in record))
    expect(appLines.length).toBeGreaterThan(0)
    for (const record of appLines) expect(record['request.id']).toBe(accessLine['request.id'])
  })
})

/** 접근 로그가 정확히 한 줄이고 레벨·필드 값이 맞는지 확인하고 그 줄을 돌려준다 */
function expectSingleAccessLog(
  level: string,
  method: string,
  path: string,
  statusCode: number,
): [LogRecord] {
  const accessLines = parseOutput().filter((record) => 'url.path' in record)
  expect(accessLines).toHaveLength(1)
  const [line] = accessLines
  expect(line).toMatchObject({
    level,
    'service.name': API_SERVICE_NAME,
    'http.request.method': method,
    'url.path': path,
    'http.response.status_code': statusCode,
  })
  expect(line['http.server.request.duration']).toBeTypeOf('number')
  expect(line['request.id']).toBeDefined()
  return [line]
}

function parseOutput(): LogRecord[] {
  return output.map((line) => JSON.parse(line) as LogRecord)
}
