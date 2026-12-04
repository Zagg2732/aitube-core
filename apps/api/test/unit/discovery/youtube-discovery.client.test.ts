import { describe, expect, it, vi } from 'vitest'
import { YouTubeDiscoveryClient } from '../../../src/modules/discovery/infra/youtube-discovery.client.js'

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
    expect((error as Error).message).toContain('쿼터를 초과')
    expect((error as Error).message).not.toContain(API_KEY)
  })
})
