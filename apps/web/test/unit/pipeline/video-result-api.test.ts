import type { AdminVideoResultResponse } from '@aitube/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchVideoResult } from '../../../src/features/pipeline/api/video-result'

const BASE_URL = 'http://api.test'
const TOKEN = 'synthetic-session-token-0001'
const VIDEO_ID = 'Ab3_dE-fGhI'
const RESULT: AdminVideoResultResponse = {
  videoId: VIDEO_ID,
  title: null,
  transcript: null,
  summary: null,
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('영상 결과 상세 조회(fetchVideoResult)', () => {
  it('고르지 않은 세대는 쿼리에서 빼고 결과 경로를 세션 토큰으로 조회한다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(RESULT))
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchVideoResult(TOKEN, VIDEO_ID, {})).toEqual({ ok: true, body: RESULT })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/pipeline/videos/${VIDEO_ID}/result`)
    expect(init?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` })
  })

  it('고른 세대를 쿼리로 붙이고 영상 ID를 경로 조각으로 한 번 인코딩한다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(RESULT))
    vi.stubGlobal('fetch', fetchMock)

    await fetchVideoResult(TOKEN, 'a/b?c', { transcriptGeneration: 2, summaryGeneration: 1 })
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `${BASE_URL}/admin/pipeline/videos/a%2Fb%3Fc/result?transcriptGeneration=2&summaryGeneration=1`,
    )
  })

  it.each([
    [404, '이 영상의 전사 잡이 없거나 요청한 세대가 없습니다.'],
    [400, '영상 ID 또는 세대 형식이 올바르지 않습니다.'],
  ])('%i는 상태 코드와 이 엔드포인트의 안내로 돌려준다', async (status, message) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status })))
    expect(await fetchVideoResult(TOKEN, VIDEO_ID, {})).toEqual({
      ok: false,
      failure: 'http',
      status,
      message,
    })
  })
})
