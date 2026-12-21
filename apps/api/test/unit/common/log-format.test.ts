// 앱 로그 형식 단위 시험: 한 줄 JSON에 글자 레벨, ISO 8601 UTC 시각, service.name만 있는 base(pid·hostname 없음).
import type { DestinationStream } from 'pino'
import { describe, expect, it } from 'vitest'
import { createAppLogger, JOBS_SERVICE_NAME } from '../../../src/common/logging/log-format.js'

const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

describe('앱 로그 형식(createAppLogger)', () => {
  it('한 줄 JSON에 글자 레벨·ISO 시각·service.name·msg를 싣고 pid·hostname은 싣지 않는다', () => {
    const lines: string[] = []
    const destination: DestinationStream = { write: (line: string) => void lines.push(line) }

    createAppLogger(JOBS_SERVICE_NAME, destination).warn({ context: 'Synth' }, '합성 경고')

    expect(lines).toHaveLength(1)
    expect(lines[0].trimEnd()).not.toContain('\n')
    const record = JSON.parse(lines[0]) as Record<string, unknown>
    expect(record).toMatchObject({
      level: 'warn',
      'service.name': 'aitube-jobs',
      context: 'Synth',
      msg: '합성 경고',
    })
    expect(record.time).toMatch(ISO_UTC_PATTERN)
    expect(record).not.toHaveProperty('pid')
    expect(record).not.toHaveProperty('hostname')
  })
})
