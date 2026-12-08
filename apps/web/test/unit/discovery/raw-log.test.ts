import { describe, expect, it, vi } from 'vitest'
import { fetchRawLogDetail, fetchRawLogList } from '../../../src/features/discovery/api/raw-log'

const baseUrl = 'http://127.0.0.1:1/다른/경로'
const id = 'ABCDEF0123456789ABCDEF01'
const token = 'synthetic-session-token-0001'
const sent = { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' }

describe('발굴 원본 응답 조회', () => {
  it('목록 경로를 고정하고 식별자를 쿼리 한 값으로 인코딩한 뒤 관리자 세션 헤더를 붙여 캐시 없이 조회한다', async () => {
    const entityId = '../원본/./?id=하나&entityId=둘#끝'
    const data = { entityId, items: [] }
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data))
    expect(await fetchRawLogList(entityId, { token, baseUrl, fetchImpl })).toEqual({
      ok: true,
      data,
    })
    const [request, options] = fetchImpl.mock.calls[0]
    const url = new URL(request.toString())
    expect(url.pathname).toBe('/admin/discovery/raw')
    expect([...url.searchParams]).toEqual([['entityId', entityId]])
    expect(url.hash).toBe('')
    expect(options).toEqual(sent)
  })

  it('상세 식별자가 24자리 16진수일 때만 원본 경로를 조회한다', async () => {
    const data = { id, body: { 항목: '합성 원본' } }
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data))
    expect(await fetchRawLogDetail(id, { token, baseUrl, fetchImpl })).toEqual({ ok: true, data })
    expect(fetchImpl).toHaveBeenCalledWith(new URL(`/admin/discovery/raw/${id}`, baseUrl), sent)
  })

  it('점 세그먼트·경로 조작·배열·형식 오류는 요청 없이 거부한다', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    for (const invalid of [
      '.',
      '..',
      '%2e%2e',
      '../preview',
      '',
      'x'.repeat(24),
      `${id}\n`,
      [id, id],
    ]) {
      expect(await fetchRawLogDetail(invalid, { token, baseUrl, fetchImpl })).toEqual({
        ok: false,
        message: '원본 응답 식별자는 24자리 16진수여야 합니다.',
      })
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('세션 토큰이 없으면 목록·상세 모두 요청하지 않고, API가 401이면 로그인 필요 결과를 돌려준다', async () => {
    const unauthorized = { ok: false, message: '관리자 로그인이 필요합니다.', unauthorized: true }
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 }))

    expect(await fetchRawLogList('synthetic01', { baseUrl, fetchImpl })).toEqual(unauthorized)
    expect(await fetchRawLogDetail(id, { baseUrl, fetchImpl })).toEqual(unauthorized)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await fetchRawLogList('synthetic01', { token, baseUrl, fetchImpl })).toEqual(
      unauthorized,
    )
    expect(await fetchRawLogDetail(id, { token, baseUrl, fetchImpl })).toEqual(unauthorized)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it.each([
    [400, '올바른 채널 또는 영상 식별자를 입력해 주세요.'],
    [404, '보관 중인 원본 응답을 찾을 수 없습니다.'],
    [503, '원본 응답 저장소에 연결할 수 없습니다.'],
    [500, 'API가 오류 상태코드(500)를 반환했습니다.'],
  ])('상태코드 %i는 응답 원문 대신 정해진 안내를 반환한다', async (status, message) => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('합성 내부 오류', { status }))
    expect(await fetchRawLogList('synthetic01', { token, baseUrl, fetchImpl })).toEqual({
      ok: false,
      message,
    })
  })

  it('연결·JSON 해석 오류에서 예외를 내보내지 않는다', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('합성 내부 오류'))
      .mockResolvedValueOnce(new Response('잘못된 JSON'))
    const result = { ok: false, message: '원본 응답 API에 연결할 수 없습니다.' }
    expect(await fetchRawLogDetail(id, { token, baseUrl, fetchImpl })).toEqual(result)
    expect(await fetchRawLogDetail(id, { token, baseUrl, fetchImpl })).toEqual(result)
  })
})
