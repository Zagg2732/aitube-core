import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchDiscoveryPreview } from '../../../src/features/discovery/api/discovery-preview'

const TOKEN = 'synthetic-session-token-0001'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('채널 발굴 프리뷰 조회(fetchDiscoveryPreview)', () => {
  it('/admin/discovery/preview를 조회해 본문을 그대로 돌려준다', async () => {
    vi.stubEnv('API_BASE_URL', 'http://api.test')
    const body: DiscoveryPreviewResponse = {
      summary: { total: 0, pass: 0, review: 0, reject: 0 },
      channels: [],
    }
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body))
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchDiscoveryPreview(TOKEN)).toEqual({ ok: true, body })
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://api.test/admin/discovery/preview')
  })
})
