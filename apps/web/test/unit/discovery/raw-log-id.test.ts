import { describe, expect, it } from 'vitest'
import { parseRawLogId } from '../../../src/features/discovery/model/raw-log-id'

const RAW_LOG_ID = 'ABCDEF0123456789ABCDEF01'

describe('원본 응답 id 해석(parseRawLogId)', () => {
  it('24자리 16진수 하나는 그대로 돌려준다', () => {
    expect(parseRawLogId(RAW_LOG_ID)).toBe(RAW_LOG_ID)
  })

  it.each([
    ['점 세그먼트', '..'],
    ['16진수가 아닌 24자', 'x'.repeat(24)],
    ['끝 줄바꿈', `${RAW_LOG_ID}\n`],
    ['배열', [RAW_LOG_ID, RAW_LOG_ID]],
  ])('%s이면 null(경로 세그먼트로 보내지 않는다)', (_label, value) => {
    expect(parseRawLogId(value)).toBeNull()
  })
})
