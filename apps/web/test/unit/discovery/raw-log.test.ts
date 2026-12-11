import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchRawLogDetail, fetchRawLogList } from '../../../src/features/discovery/api/raw-log'

type Respond = () => Promise<Response>

const BASE_URL = 'http://api.test'
const RAW_LOG_ID = 'ABCDEF0123456789ABCDEF01'
const TOKEN = 'synthetic-session-token-0001'

beforeEach(() => {
  vi.stubEnv('API_BASE_URL', BASE_URL)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('발굴 원본 응답 조회', () => {
  it('목록 경로를 고정하고 식별자를 쿼리 한 값으로 인코딩해 조회한다', async () => {
    const entityId = '../원본/./?id=하나&entityId=둘#끝'
    const body = { entityId, items: [] }
    const fetchMock = stubFetch(async () => Response.json(body))
    expect(await fetchRawLogList(TOKEN, entityId)).toEqual({ ok: true, body })
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname).toBe('/admin/discovery/raw')
    expect([...url.searchParams]).toEqual([['entityId', entityId]])
    expect(url.hash).toBe('')
  })

  it('상세 식별자가 24자리 16진수이면 원본 경로를 조회한다', async () => {
    const body = { id: RAW_LOG_ID, body: { 항목: '합성 원본' } }
    const fetchMock = stubFetch(async () => Response.json(body))
    expect(await fetchRawLogDetail(TOKEN, RAW_LOG_ID)).toEqual({ ok: true, body })
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE_URL}/admin/discovery/raw/${RAW_LOG_ID}`)
  })

  it.each([
    [400, '올바른 채널 또는 영상 식별자를 입력해 주세요.'],
    [404, '보관 중인 원본 응답을 찾을 수 없습니다.'],
    [503, '원본 응답 저장소에 연결할 수 없습니다.'],
  ])('상태코드 %i는 응답 원문 대신 이 엔드포인트의 안내를 돌려준다', async (status, message) => {
    stubFetch(async () => new Response('합성 내부 오류', { status }))
    expect(await fetchRawLogList(TOKEN, 'synthetic01')).toEqual({
      ok: false,
      failure: 'http',
      status,
      message,
    })
  })

  it('연결 실패는 원본 응답 전용 안내를 돌려준다', async () => {
    stubFetch(() => Promise.reject(new TypeError('fetch failed')))
    expect(await fetchRawLogDetail(TOKEN, RAW_LOG_ID)).toEqual({
      ok: false,
      failure: 'unreachable',
      message: '원본 응답 API에 연결할 수 없습니다.',
    })
  })
})

function stubFetch(respond: Respond) {
  const fetchMock = vi.fn<typeof fetch>(respond)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
