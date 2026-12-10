import { describe, expect, it } from 'vitest'
import { sanitizeMongoMessage } from '../../../src/common/mongo/mongo-error.js'

/** 정제된 오류에 실리면 안 되는 사용자·비밀번호(원문·인코딩) */
const CREDENTIAL_PATTERN = /synthUser|p@ss\/w0rd|p%40ss%2Fw0rd/

describe('Mongo 오류 메시지 정제(sanitizeMongoMessage)', () => {
  it('다중 호스트 URI에서도 사용자명과 비밀번호(인코딩·디코딩)를 문자열 처리로 치환한다', () => {
    const uri =
      'mongodb://synthUser:p%40ss%2Fw0rd@h1.invalid:27017,h2.invalid:27018/aitube?replicaSet=rs0'
    const message = [
      `auth failed for synthUser`,
      'password p@ss/w0rd',
      'raw p%40ss%2Fw0rd',
      `uri ${uri}`,
    ].join(' | ')

    const sanitized = sanitizeMongoMessage(message, uri)

    expect(sanitized).not.toMatch(CREDENTIAL_PATTERN)
    expect(sanitized).toContain('mongodb://[REDACTED]@h1.invalid:27017,h2.invalid:27018/aitube')
    expect(sanitized).toContain('password [REDACTED]')
  })

  it('srv·단일 호스트·자격 증명 없는 URI와 잘못된 인코딩에서도 예외 없이 처리한다', () => {
    expect(
      sanitizeMongoMessage('x synthPw1 y', 'mongodb+srv://u1:synthPw1@cluster.invalid/?w=1'),
    ).toBe('x [REDACTED] y')
    expect(sanitizeMongoMessage('no creds here', 'mongodb://h1.invalid:27017/aitube')).toBe(
      'no creds here',
    )
    expect(sanitizeMongoMessage('bad %E0%A4%A pw', 'mongodb://u2:%E0%A4%A@h.invalid/')).toBe(
      'bad [REDACTED] pw',
    )
  })
})
