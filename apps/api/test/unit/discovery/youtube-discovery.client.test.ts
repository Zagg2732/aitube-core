import { describe, expect, it, vi } from 'vitest'
import {
  YouTubeDiscoveryClient,
  YouTubeQuotaExceededError,
} from '../../../src/modules/discovery/infra/youtube-discovery.client.js'

const API_KEY = 'synthetic-test-key'

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('YouTube 수집 클라이언트(YouTubeDiscoveryClient)', () => {
  it('검색은 1페이지 파라미터로 요청하고 키는 헤더로만 보낸다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ items: [{ id: { channelId: 'UCa' } }] }))
    const client = new YouTubeDiscoveryClient(API_KEY, fetchImpl)

    const result = await client.searchChannels('"AI 개발" -부업')

    expect(result.items).toEqual([{ id: { channelId: 'UCa' } }])
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.origin + url.pathname).toBe('https://www.googleapis.com/youtube/v3/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      part: 'snippet',
      type: 'channel',
      order: 'relevance',
      regionCode: 'KR',
      relevanceLanguage: 'ko',
      topicId: '/m/07c1v',
      maxResults: '50',
      q: '"AI 개발" -부업',
    })
    expect(url.href).not.toContain(API_KEY)
    expect(init.headers).toEqual({ 'X-goog-api-key': API_KEY })
  })

  it('채널 상세는 ID 50개를 한 번의 요청으로 조회한다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ items: [] }))
    const ids = Array.from({ length: 50 }, (_, index) => `UC${index}`)

    await new YouTubeDiscoveryClient(API_KEY, fetchImpl).getChannels(ids)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url] = fetchImpl.mock.calls[0] as unknown as [URL]
    expect(url.pathname).toBe('/youtube/v3/channels')
    expect(url.searchParams.get('part')).toBe('snippet,statistics,contentDetails')
    expect(url.searchParams.get('id')).toBe(ids.join(','))
  })

  it('403 quotaExceeded는 쿼터 초과 메시지로 throw하고 키를 담지 않는다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } }, 403),
    )
    const client = new YouTubeDiscoveryClient(API_KEY, fetchImpl)

    const error = await client.searchChannels('AI').catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(YouTubeQuotaExceededError)
    expect((error as Error).message).toContain('쿼터를 초과')
    expect((error as Error).message).not.toContain(API_KEY)
  })

  it('최근 업로드는 part 4종·maxResults=10·playlistId로 요청하고 키는 헤더로만 보낸다', async () => {
    // 실제 playlistItems.list 항목 형태를 따른 합성 항목(가짜 ID·제목)
    const item = {
      id: 'PLIsynthetic0001',
      snippet: {
        title: '유튜브 영상 01',
        channelId: 'UCsynthetic0001',
        playlistId: 'UUsynthetic0001',
        position: 0,
        resourceId: { kind: 'youtube#video', videoId: 'synthVideo01' },
        thumbnails: { default: { url: 'https://example.invalid/t.jpg', width: 120, height: 90 } },
      },
      contentDetails: { videoId: 'synthVideo01', videoPublishedAt: '2026-12-01T00:00:00Z' },
      status: { privacyStatus: 'public' },
    }
    const fetchImpl = vi.fn(async () => jsonResponse({ nextPageToken: 'synthNext', items: [item] }))

    const result = await new YouTubeDiscoveryClient(API_KEY, fetchImpl).getRecentUploads(
      'UUsynthetic0001',
    )

    expect(result.items).toEqual([item])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit]
    expect(url.origin + url.pathname).toBe('https://www.googleapis.com/youtube/v3/playlistItems')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      part: 'id,snippet,contentDetails,status',
      playlistId: 'UUsynthetic0001',
      maxResults: '10',
    })
    expect(url.href).not.toContain(API_KEY)
    expect(init.headers).toEqual({ 'X-goog-api-key': API_KEY })
  })

  it('404 playlistNotFound는 쿼터 초과와 구분된 오류로 throw하고 키를 담지 않는다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { code: 404, errors: [{ reason: 'playlistNotFound' }] } }, 404),
    )

    const error = await new YouTubeDiscoveryClient(API_KEY, fetchImpl)
      .getRecentUploads('UUmissing')
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(YouTubeQuotaExceededError)
    expect((error as Error).message).toContain('404 playlistNotFound')
    expect((error as Error).message).not.toContain(API_KEY)
  })

  it('400 API_KEY_INVALID는 details reason과 Google 오류 message를 메시지에 담는다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: 400,
            message: 'API key not valid. Please pass a valid API key.',
            errors: [{ reason: 'badRequest' }],
            details: [{ reason: 'API_KEY_INVALID' }],
          },
        },
        400,
      ),
    )

    const error = await new YouTubeDiscoveryClient(API_KEY, fetchImpl)
      .getRecentUploads('UUsynthetic0001')
      .catch((caught: Error) => caught)

    expect((error as Error).message).toBe(
      'YouTube playlistItems.list 요청 실패: 400 badRequest (API_KEY_INVALID) API key not valid. Please pass a valid API key.',
    )
  })

  it('Google 오류 message에 키 문자열이 들어 있으면 [REDACTED]로 치환한다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        { error: { message: `Key ${API_KEY} is blocked.`, errors: [{ reason: 'forbidden' }] } },
        403,
      ),
    )

    const error = await new YouTubeDiscoveryClient(API_KEY, fetchImpl)
      .searchChannels('AI')
      .catch((caught: Error) => caught)

    expect((error as Error).message).toBe(
      'YouTube search.list 요청 실패: 403 forbidden Key [REDACTED] is blocked.',
    )
    expect((error as Error).message).not.toContain(API_KEY)
  })
})
