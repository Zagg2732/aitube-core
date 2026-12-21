// onRequestError 시험: 서버 오류를 error 한 줄로 남기되 쿼리·요청 헤더(쿠키)는 싣지 않는다.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestError } from '../../src/instrumentation'

const STACK_FRAME_START = /^\s+at /

const logLines = vi.hoisted((): string[] => [])

vi.mock('../../src/lib/server-logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lib/server-logger')>()
  return {
    ...original,
    serverLogger: original.createServerLogger({
      write: (line: string) => void logLines.push(line),
    }),
  }
})

const COOKIE_VALUE = 'synthetic-session-cookie-0001'
const BODY_MARKER = 'OBS_SYNTHETIC_BODY'
const ERROR_REQUEST = { path: '/admin/review', method: 'POST', headers: {} }
const ACTION_CONTEXT = {
  routerKind: 'App Router',
  routePath: '/admin/review',
  routeType: 'action',
  renderSource: 'react-server-components',
  revalidateReason: undefined,
} as const

afterEach(() => {
  logLines.length = 0
  vi.unstubAllEnvs()
})

describe('instrumentation onRequestError', () => {
  it('쿼리 달린 경로의 오류를 쿼리 없는 url.path로 한 줄 남기고 쿠키 헤더 값은 싣지 않는다', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    const error = Object.assign(new Error('합성 렌더 오류'), { digest: 'synthetic-digest' })

    await onRequestError(
      error,
      {
        path: '/videos/v1?q=합성검색',
        method: 'GET',
        headers: { cookie: `aitube_admin_session=${COOKIE_VALUE}` },
      },
      {
        routerKind: 'App Router',
        routePath: '/videos/[id]',
        routeType: 'render',
        renderSource: 'server-rendering',
        revalidateReason: undefined,
      },
    )

    expect(logLines).toHaveLength(1)
    expect(logLines[0]).not.toContain(COOKIE_VALUE)
    expect(logLines[0]).not.toContain('합성검색')
    expect(JSON.parse(logLines[0])).toMatchObject({
      level: 'error',
      'http.request.method': 'GET',
      'url.path': '/videos/v1',
      'next.route.path': '/videos/[id]',
      'next.router.kind': 'App Router',
      'next.route.type': 'render',
      'exception.type': 'Error',
      'exception.stacktrace': expect.stringMatching(STACK_FRAME_START),
      'next.error.digest': 'synthetic-digest',
    })
  })

  it('요청 본문이 섞인 예외 메시지(Error·비-Error 모두)는 메시지·스택 어디에도 싣지 않는다', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')

    await onRequestError(
      new SyntaxError(`합성 해석 실패: ${BODY_MARKER}\n두 번째 줄 ${BODY_MARKER}`),
      ERROR_REQUEST,
      ACTION_CONTEXT,
    )
    await onRequestError(`던진 문자열 ${BODY_MARKER}`, ERROR_REQUEST, ACTION_CONTEXT)

    expect(logLines).toHaveLength(2)
    for (const line of logLines) expect(line).not.toContain(BODY_MARKER)
    expect(JSON.parse(logLines[0])).toMatchObject({ 'exception.type': 'SyntaxError' })
    expect(JSON.parse(logLines[0])).not.toHaveProperty('exception.message')
    expect(JSON.parse(logLines[1])).toEqual(expect.objectContaining({ 'exception.type': 'string' }))
    expect(JSON.parse(logLines[1])).not.toHaveProperty('exception.message')
  })
})
