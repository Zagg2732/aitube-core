// 접근 로그의 경로 규칙 단위 시험: 쿼리·호스트·사용자 정보를 빼고 origin-form 철자는 그대로 둔다.
// 레벨·필드·한 줄 기록은 test/http/request-log.http.test.ts가 실제 앱으로 확인한다.
import { describe, expect, it } from 'vitest'
import { extractRequestPath } from '../../../src/common/http/access-log.middleware.js'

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
