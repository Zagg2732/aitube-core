import { describe, expect, it } from 'vitest'
import { buildQuotaConsoleUrl } from '../../../src/features/quota/model/build-quota-console-url'

const QUOTA_CONSOLE_URL = 'https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas'
const PROJECT_ID = 'my-project-123'

describe('GCP 할당량 콘솔 URL(buildQuotaConsoleUrl)', () => {
  it('프로젝트 ID와 authuser의 앞뒤 공백을 지우고 둘 다 붙인 URL을 만든다', () => {
    expect(buildQuotaConsoleUrl({ projectId: ` ${PROJECT_ID} `, authuser: ' 1 ' })).toBe(
      `${QUOTA_CONSOLE_URL}?project=${PROJECT_ID}&authuser=1`,
    )
  })

  it.each([
    ['없으면', undefined],
    ['숫자가 아니면', '1a'],
  ])('authuser가 %s authuser 파라미터를 붙이지 않는다', (_label, authuser) => {
    expect(buildQuotaConsoleUrl({ projectId: PROJECT_ID, authuser })).toBe(
      `${QUOTA_CONSOLE_URL}?project=${PROJECT_ID}`,
    )
  })

  it.each([
    ['없으면', undefined],
    ['공백뿐이면', '   '],
  ])('프로젝트 ID가 %s null을 반환한다', (_label, projectId) => {
    expect(buildQuotaConsoleUrl({ projectId, authuser: '0' })).toBeNull()
  })

  it('특수문자가 든 프로젝트 ID는 쿼리 값으로 인코딩한다', () => {
    const url = buildQuotaConsoleUrl({ projectId: 'a&b=c #d/é' })
    expect(url).toBe(`${QUOTA_CONSOLE_URL}?project=a%26b%3Dc+%23d%2F%C3%A9`)
    expect(new URL(url ?? '').searchParams.get('project')).toBe('a&b=c #d/é')
  })
})
