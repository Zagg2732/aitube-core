import { describe, expect, it, vi } from 'vitest'
import { fetchRawLogDetail, fetchRawLogList } from '../../../src/features/discovery/api/raw-log'

const BASE_URL = 'http://127.0.0.1:1/다른/경로'
const RAW_LOG_ID = 'ABCDEF0123456789ABCDEF01'
const TOKEN = 'synthetic-session-token-0001'
const SENT_INIT = { headers: { authorization: `Bearer ${TOKEN}` }, cache: 'no-store' }

describe('발굴 원본 응답 조회', () => {
  it('목록 경로를 고정하고 식별자를 쿼리 한 값으로 인코딩한 뒤 관리자 세션 헤더를 붙여 캐시 없이 조회한다', async () => {
    const entityId = '../원본/./?id=하나&entityId=둘#끝'
    const data = { entityId, items: [] }
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data))
    expect(await fetchRawLogList(entityId, { token: TOKEN, baseUrl: BASE_URL, fetchImpl })).toEqual(
      { ok: true, data },
    )
    const [request, init] = fetchImpl.mock.calls[0]
    const url = new URL(request.toString())
    expect(url.pathname).toBe('/admin/discovery/raw')
    expect([...url.searchParams]).toEqual([['entityId', entityId]])
    expect(url.hash).toBe('')
    expect(init).toEqual(SENT_INIT)
  })

  it('상세 식별자가 24자리 16진수이면 원본 경로를 조회한다', async () => {
    const data = { id: RAW_LOG_ID, body: { 항목: '합성 원본' } }
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data))
    expect(
      await fetchRawLogDetail(RAW_LOG_ID, { token: TOKEN, baseUrl: BASE_URL, fetchImpl }),
    ).toEqual({ ok: true, data })
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL(`/admin/discovery/raw/${RAW_LOG_ID}`, BASE_URL),
      SENT_INIT,
    )
  })

  it.each([
    ['점 세그먼트', '..'],
    ['16진수가 아닌 24자', 'x'.repeat(24)],
    ['끝 줄바꿈', `${RAW_LOG_ID}\n`],
    ['배열', [RAW_LOG_ID, RAW_LOG_ID]],
  ])('상세 식별자가 %s이면 요청 없이 거부한다', async (_label, invalid) => {
    const fetchImpl = vi.fn<typeof fetch>()
    expect(
      await fetchRawLogDetail(invalid, { token: TOKEN, baseUrl: BASE_URL, fetchImpl }),
    ).toEqual({ ok: false, message: '원본 응답 식별자는 24자리 16진수여야 합니다.' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('세션 토큰이 없으면 요청하지 않고 로그인 필요 결과를 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    expect(await fetchRawLogList('synthetic01', { baseUrl: BASE_URL, fetchImpl })).toEqual({
      ok: false,
      message: '관리자 로그인이 필요합니다.',
      unauthorized: true,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    [401, { ok: false, message: '관리자 로그인이 필요합니다.', unauthorized: true }],
    [400, { ok: false, message: '올바른 채널 또는 영상 식별자를 입력해 주세요.' }],
    [404, { ok: false, message: '보관 중인 원본 응답을 찾을 수 없습니다.' }],
    [503, { ok: false, message: '원본 응답 저장소에 연결할 수 없습니다.' }],
    [500, { ok: false, message: 'API가 오류 상태코드(500)를 반환했습니다.' }],
  ])('상태코드 %i는 응답 원문 대신 정해진 결과를 돌려준다', async (status, expected) => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('합성 내부 오류', { status }))
    expect(
      await fetchRawLogList('synthetic01', { token: TOKEN, baseUrl: BASE_URL, fetchImpl }),
    ).toEqual(expected)
  })

  it.each([
    ['연결 오류', () => Promise.reject(new Error('합성 내부 오류'))],
    ['JSON 해석 오류', () => Promise.resolve(new Response('잘못된 JSON'))],
  ])('%s에서 예외를 내보내지 않는다', async (_label, respond) => {
    const fetchImpl = vi.fn<typeof fetch>(respond)
    expect(
      await fetchRawLogDetail(RAW_LOG_ID, { token: TOKEN, baseUrl: BASE_URL, fetchImpl }),
    ).toEqual({ ok: false, message: '원본 응답 API에 연결할 수 없습니다.' })
  })
})
