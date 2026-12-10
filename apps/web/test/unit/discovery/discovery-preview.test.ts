import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { describe, expect, it, vi } from 'vitest'
import { fetchDiscoveryPreview } from '../../../src/features/discovery/api/discovery-preview'

const BASE_URL = 'http://api.test'
const TOKEN = 'synthetic-session-token-0001'
const UNAUTHORIZED_RESULT = {
  ok: false,
  message: '관리자 로그인이 필요합니다.',
  unauthorized: true,
}

describe('채널 발굴 프리뷰 조회(fetchDiscoveryPreview)', () => {
  it('200 응답이면 /admin/discovery/preview를 관리자 세션 헤더와 no-store로 조회해 본문을 그대로 돌려준다', async () => {
    const body: DiscoveryPreviewResponse = {
      summary: { total: 0, pass: 0, review: 0, reject: 0 },
      channels: [],
    }
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body))

    expect(await fetchDiscoveryPreview({ token: TOKEN, baseUrl: BASE_URL, fetchImpl })).toEqual({
      ok: true,
      data: body,
    })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(String(url)).toBe('http://api.test/admin/discovery/preview')
    expect(init).toEqual({ headers: { authorization: `Bearer ${TOKEN}` }, cache: 'no-store' })
  })

  it('세션 토큰이 없으면 요청하지 않고 로그인 필요 결과를 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    expect(await fetchDiscoveryPreview({ baseUrl: BASE_URL, fetchImpl })).toEqual(
      UNAUTHORIZED_RESULT,
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    [401, UNAUTHORIZED_RESULT],
    [503, { ok: false, message: 'API가 오류 상태코드(503)를 반환했습니다.' }],
  ])('API가 %i를 반환하면 정해진 실패 결과를 돌려준다', async (status, expected) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status }))
    expect(await fetchDiscoveryPreview({ token: TOKEN, baseUrl: BASE_URL, fetchImpl })).toEqual(
      expected,
    )
  })

  it('연결이 실패하면 예외 대신 연결 불가 결과를 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'))
    expect(await fetchDiscoveryPreview({ token: TOKEN, baseUrl: BASE_URL, fetchImpl })).toEqual({
      ok: false,
      message: 'API에 연결할 수 없습니다.',
    })
  })
})
