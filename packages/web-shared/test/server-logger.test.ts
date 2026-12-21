// 웹 앱 서버 로그 형식 단위 시험: 한 줄 JSON에 글자 레벨, ISO 8601 UTC 시각, 앱이 넘긴 service.name만 있는 base(pid·hostname 없음).
import type { DestinationStream } from 'pino'
import { describe, expect, it } from 'vitest'
import { createServerLogger } from '../src/server-logger'

const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

describe('웹 앱 서버 로그 형식(createServerLogger)', () => {
  it('한 줄 JSON에 글자 레벨·ISO 시각·service.name·msg를 싣고 pid·hostname은 싣지 않는다', () => {
    const lines: string[] = []
    const destination: DestinationStream = { write: (line: string) => void lines.push(line) }

    createServerLogger('aitube-web', destination).error({ 'error.type': 'http' }, '합성 오류')

    expect(lines).toHaveLength(1)
    expect(lines[0].trimEnd()).not.toContain('\n')
    const record = JSON.parse(lines[0]) as Record<string, unknown>
    expect(record).toMatchObject({
      level: 'error',
      'service.name': 'aitube-web',
      'error.type': 'http',
      msg: '합성 오류',
    })
    expect(record.time).toMatch(ISO_UTC_PATTERN)
    expect(record).not.toHaveProperty('pid')
    expect(record).not.toHaveProperty('hostname')
  })
})
