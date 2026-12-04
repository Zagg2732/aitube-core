import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import { fetchDiscoveryPreview } from '../../../src/features/discovery/api/discovery-preview'

const BASE_URL = 'http://api.test'

const body: DiscoveryPreviewResponse = {
  ruleVersion: 'v1',
  evaluatedAt: '2026-12-04T00:00:00.000Z',
  totalSearchItems: 0,
  uniqueChannelCount: 0,
  duplicateChannelCount: 0,
  missingChannelIds: [],
  summary: { total: 0, pass: 0, review: 0, reject: 0 },
  channels: [],
}

describe('채널 발굴 프리뷰 조회(fetchDiscoveryPreview)', () => {
  it('200 응답이면 /admin/discovery/preview를 no-store로 조회해 본문을 그대로 돌려준다', async () => {
    let calledUrl = ''
    let calledInit: RequestInit | undefined
    const fetchImpl: typeof fetch = async (input, init) => {
      calledUrl = String(input)
      calledInit = init
      return Response.json(body)
    }

    const result = await fetchDiscoveryPreview({ baseUrl: BASE_URL, fetchImpl })

    expect(result).toEqual({ ok: true, data: body })
    expect(calledUrl).toBe('http://api.test/admin/discovery/preview')
    expect(calledInit?.cache).toBe('no-store')
  })

  it('API가 503을 반환하면 상태코드를 담은 실패 결과를 돌려준다', async () => {
    const fetchImpl: typeof fetch = async () => new Response('unavailable', { status: 503 })

    expect(await fetchDiscoveryPreview({ baseUrl: BASE_URL, fetchImpl })).toEqual({
      ok: false,
      message: 'API가 오류 상태코드(503)를 반환했습니다.',
    })
  })

  it('연결이 실패하면 예외 대신 연결 불가 결과를 돌려준다', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError('fetch failed')
    }

    expect(await fetchDiscoveryPreview({ baseUrl: BASE_URL, fetchImpl })).toEqual({
      ok: false,
      message: 'API에 연결할 수 없습니다.',
    })
  })
})
