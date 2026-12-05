import { describe, expect, it } from 'vitest'
import { buildQuotaConsoleUrl } from '../../../src/features/quota/api/quota-console-url'

const BASE = 'https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas'

describe('GCP 할당량 콘솔 URL(buildQuotaConsoleUrl)', () => {
  it('프로젝트 ID와 authuser가 있으면 둘 다 붙인 URL을 만든다', () => {
    expect(buildQuotaConsoleUrl({ projectId: ' my-project-123 ', authuser: ' 1 ' })).toBe(
      `${BASE}?project=my-project-123&authuser=1`,
    )
  })

  it('authuser가 없거나 숫자가 아니면 authuser 파라미터를 붙이지 않는다', () => {
    const expected = `${BASE}?project=my-project-123`
    expect(buildQuotaConsoleUrl({ projectId: 'my-project-123' })).toBe(expected)
    expect(buildQuotaConsoleUrl({ projectId: 'my-project-123', authuser: '' })).toBe(expected)
    expect(buildQuotaConsoleUrl({ projectId: 'my-project-123', authuser: '1a' })).toBe(expected)
    expect(buildQuotaConsoleUrl({ projectId: 'my-project-123', authuser: '-1' })).toBe(expected)
  })

  it('프로젝트 ID가 없거나 비어 있거나 공백뿐이면 null을 반환한다', () => {
    expect(buildQuotaConsoleUrl({})).toBeNull()
    expect(buildQuotaConsoleUrl({ projectId: '' })).toBeNull()
    expect(buildQuotaConsoleUrl({ projectId: '   ', authuser: '0' })).toBeNull()
  })

  it('특수문자가 든 프로젝트 ID는 쿼리 값으로 인코딩한다', () => {
    const url = buildQuotaConsoleUrl({ projectId: 'a&b=c #d/é' })
    expect(url).toBe(`${BASE}?project=a%26b%3Dc+%23d%2F%C3%A9`)
    expect(new URL(url ?? '').searchParams.get('project')).toBe('a&b=c #d/é')
  })
})
