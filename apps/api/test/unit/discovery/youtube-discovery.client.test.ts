import { describe, expect, it, vi } from 'vitest'
import {
  type RawLogEntry,
  RawLogIncompleteError,
  RawLogSaveError,
  type RawLogSink,
  YouTubeQuotaExceededError,
} from '../../../src/common/youtube/youtube-list.client.js'
import type { YouTubeVideo } from '../../../src/modules/discovery/client/youtube.types.js'
import {
  toRecentVideo,
  toVideoFacts,
  YouTubeDiscoveryClient,
} from '../../../src/modules/discovery/client/youtube-discovery.client.js'
import { DISCOVERY_SEARCH_DEFAULTS } from '../../../src/modules/discovery/domain/discovery-search.js'

const API_KEY = 'synthetic-test-key'
const SEARCH_TOKEN_PATTERN = /page_synthetic|next_synthetic|prev_synthetic/
const noopSink: RawLogSink = { save: async () => {} }
const failingSink: RawLogSink = {
  save: async () => {
    throw new Error('합성 저장 오류')
  },
}

describe('YouTube 수집 클라이언트(YouTubeDiscoveryClient)', () => {
  it('검색은 1페이지 파라미터로 요청하고 키는 헤더로만 보낸다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ items: [{ id: { channelId: 'UCa' } }] }))
    const client = new YouTubeDiscoveryClient(API_KEY, noopSink, fetchImpl)

    const result = await client.searchChannels({
      ...DISCOVERY_SEARCH_DEFAULTS,
      query: '"AI 개발" -부업',
    })

    expect(result.data.items).toEqual([{ id: { channelId: 'UCa' } }])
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

    await new YouTubeDiscoveryClient(API_KEY, noopSink, fetchImpl).getChannels(ids)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url] = fetchImpl.mock.calls[0] as unknown as [URL]
    expect(url.pathname).toBe('/youtube/v3/channels')
    expect(url.searchParams.get('part')).toBe('snippet,statistics,contentDetails')
    expect(url.searchParams.get('id')).toBe(ids.join(','))
  })

  it('핸들은 channels.list의 forHandle로 전달하고 같은 파라미터를 원본 로그에 저장한다', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ items: [] }))
    const save = vi.fn<RawLogSink['save']>()
    const client = new YouTubeDiscoveryClient(API_KEY, { save }, fetchImpl)
    await client.findChannel({ forHandle: '@합성' })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url] = fetchImpl.mock.calls[0] as [URL, RequestInit]
    expect(url.pathname).toBe('/youtube/v3/channels')
    const params = { part: 'snippet,statistics,contentDetails', forHandle: '@합성' }
    expect(Object.fromEntries(url.searchParams)).toEqual(params)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ resource: 'channels', params }))
  })

  it('지정한 검색 옵션과 페이지 토큰을 전송하고 다음 토큰은 원본 로그에서 가린다', async () => {
    const log = vi.fn<RawLogSink['save']>(async () => {})
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ items: [], nextPageToken: 'next_synthetic', prevPageToken: 'prev_synthetic' }),
    )
    const client = new YouTubeDiscoveryClient(API_KEY, { save: log }, fetchImpl)
    const result = await client.searchChannels({
      query: '합성 검색',
      order: 'videoCount',
      regionCode: 'CA',
      relevanceLanguage: 'fr',
      topicId: null,
      pageToken: 'page_synthetic',
    })

    expect(Object.fromEntries((fetchImpl.mock.calls[0][0] as URL).searchParams)).toEqual({
      part: 'snippet',
      type: 'channel',
      maxResults: '50',
      order: 'videoCount',
      regionCode: 'CA',
      relevanceLanguage: 'fr',
      q: '합성 검색',
      pageToken: 'page_synthetic',
    })
    expect(result.data.nextPageToken).toBe('next_synthetic')
    expect(JSON.stringify(log.mock.calls[0][0])).not.toMatch(SEARCH_TOKEN_PATTERN)
  })

  it('403 quotaExceeded는 쿼터 초과 오류로 throw한다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } }, 403),
    )
    const client = new YouTubeDiscoveryClient(API_KEY, noopSink, fetchImpl)

    const error = await client
      .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(YouTubeQuotaExceededError)
    expect((error as Error).message).toContain('쿼터를 초과')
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

    const result = await new YouTubeDiscoveryClient(API_KEY, noopSink, fetchImpl).getRecentUploads(
      'UUsynthetic0001',
    )

    expect(result.data.items).toEqual([item])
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

  it('404 playlistNotFound는 쿼터 초과와 구분된 오류로 throw한다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { code: 404, errors: [{ reason: 'playlistNotFound' }] } }, 404),
    )

    const error = await new YouTubeDiscoveryClient(API_KEY, noopSink, fetchImpl)
      .getRecentUploads('UUmissing')
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(YouTubeQuotaExceededError)
    expect((error as Error).message).toContain('404 playlistNotFound')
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

    const error = await new YouTubeDiscoveryClient(API_KEY, noopSink, fetchImpl)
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

    const error = await new YouTubeDiscoveryClient(API_KEY, noopSink, fetchImpl)
      .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
      .catch((caught: Error) => caught)

    expect((error as Error).message).toBe(
      'YouTube search.list 요청 실패: 403 forbidden Key [REDACTED] is blocked.',
    )
  })

  it('결과와 함께 저장된 원본 문서의 fetchedAt(요청 시작 시각)을 같은 값으로 돌려준다', async () => {
    const { entries, sink } = capturingSink()
    const fetchImpl = vi.fn(async () => jsonResponse({ items: [] }))
    const before = Date.now()

    const result = await new YouTubeDiscoveryClient(API_KEY, sink, fetchImpl).getChannels(['UCa'])

    expect(entries).toHaveLength(1)
    expect(result.fetchedAt).toEqual(entries[0].fetchedAt)
    expect(result.fetchedAt.getTime()).toBeGreaterThanOrEqual(before)
  })

  it('원본 저장이 reject하면 성공 응답이어도 결과 없이 저장 실패 오류로 throw한다', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ items: [{ id: { channelId: 'UCa' } }] }))
    const client = new YouTubeDiscoveryClient(API_KEY, failingSink, fetchImpl)

    const outcome = await client.searchChannels(DISCOVERY_SEARCH_DEFAULTS).then(
      (result) => ({ result }),
      (error: Error) => ({ error }),
    )

    expect(outcome).not.toHaveProperty('result')
    expect((outcome as { error: Error }).error).toBeInstanceOf(RawLogSaveError)
    expect((outcome as { error: Error }).error.message).toContain('합성 저장 오류')
  })

  it('실패 응답의 원본 저장도 reject하면 저장 실패 오류가 우선하고 두 원인을 모두 담는다', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } }, 403),
    )
    const client = new YouTubeDiscoveryClient(API_KEY, failingSink, fetchImpl)

    const error = await client
      .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(RawLogSaveError)
    expect(error).not.toBeInstanceOf(YouTubeQuotaExceededError)
    expect((error as Error).message).toContain('합성 저장 오류')
    expect((error as Error).message).toContain('쿼터를 초과')
  })

  it('형식이 어긋난 오류 본문도 먼저 저장하고, 포매터 예외 없이 일반 오류로 throw한다', async () => {
    const weirdBodies = [
      { error: { code: 400, details: [null, { reason: 5 }, 'x'], errors: 'nope', message: 7 } },
      { error: 'plain string error' },
      null,
    ]
    for (const weird of weirdBodies) {
      const { entries, sink } = capturingSink()
      const client = new YouTubeDiscoveryClient(API_KEY, sink, async () => jsonResponse(weird, 400))

      const error = await client
        .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
        .catch((caught: Error) => caught)

      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ ok: false, status: 400, body: weird })
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(TypeError)
      expect(error).not.toBeInstanceOf(RawLogSaveError)
      expect((error as Error).message).toContain('search.list 요청 실패: 400')
    }
  })

  it('JSON 이스케이프로 온 키와 params에 든 키도 디코딩된 값 기준으로 [REDACTED] 처리해 저장하고, 반환 data에도 원문 키가 없다', async () => {
    // "synthetic-test-key"의 첫 글자를 s로 이스케이프한 원문(문자열 치환으로는 잡히지 않는 형태)
    const escapedKey = `\\u0073${API_KEY.slice(1)}`
    // 가공 필드(제목·설명)에 키가 섞인 합성 성공 응답
    const item = `{"id":{"channelId":"UCa"},"snippet":{"title":"제목 ${escapedKey}","description":"설명 ${API_KEY}"}}`
    const text = `{"items":[${item}],"note":"echo ${escapedKey}","${escapedKey}":{"nested":["${escapedKey}"]}}`
    const { entries, sink } = capturingSink()
    const client = new YouTubeDiscoveryClient(
      API_KEY,
      sink,
      async () => new Response(text, { status: 200 }),
    )

    const result = await client.searchChannels({
      ...DISCOVERY_SEARCH_DEFAULTS,
      query: `AI ${API_KEY}`,
    })

    const redactedBody = {
      items: [
        {
          id: { channelId: 'UCa' },
          snippet: { title: '제목 [REDACTED]', description: '설명 [REDACTED]' },
        },
      ],
      note: 'echo [REDACTED]',
      '[REDACTED]': { nested: ['[REDACTED]'] },
    }
    expect(JSON.stringify(entries[0])).not.toContain(API_KEY)
    expect(entries[0].body).toEqual(redactedBody)
    expect(entries[0].params.q).toBe('AI [REDACTED]')
    expect(JSON.stringify(result.data)).not.toContain(API_KEY)
    expect(result.data).toEqual(redactedBody)
  })

  it('저장 실패 오류는 키를 치환한 메시지만 담고 원본 예외를 cause로 붙이지 않는다', async () => {
    const leakingSink: RawLogSink = {
      save: async () => {
        throw new Error(`저장소 오류 ${API_KEY}`)
      },
    }
    const client = new YouTubeDiscoveryClient(API_KEY, leakingSink, async () =>
      jsonResponse({ items: [] }),
    )

    const error = await client
      .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(RawLogSaveError)
    expect((error as Error).message).toBe('원본 로그 저장 실패: 저장소 오류 [REDACTED]')
    expect((error as Error).cause).toBeUndefined()
  })

  it('응답 본문 스트림이 실패하면 body:null·ok:false로 기록을 시도하고 수집 중단 오류로 throw한다', async () => {
    for (const status of [503, 200]) {
      const { entries, sink } = capturingSink()
      const client = new YouTubeDiscoveryClient(
        API_KEY,
        sink,
        async () => new Response(brokenBody(), { status }),
      )

      const error = await client
        .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
        .catch((caught: Error) => caught)

      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ status, ok: false, body: null })
      expect(entries[0].bodyReadError).toContain('합성 스트림 오류 [REDACTED]')
      expect(error).toBeInstanceOf(RawLogIncompleteError)
      expect(error).toBeInstanceOf(RawLogSaveError)
      expect((error as Error).message).toContain('실패 기록은 저장됨')
    }

    // 실패 기록 저장까지 실패해도 같은 중단 오류이고 두 원인을 모두 담는다
    const client = new YouTubeDiscoveryClient(
      API_KEY,
      failingSink,
      async () => new Response(brokenBody(), { status: 503 }),
    )
    const error = await client
      .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
      .catch((caught: Error) => caught)
    expect(error).toBeInstanceOf(RawLogIncompleteError)
    expect((error as Error).message).toContain('합성 스트림 오류')
    expect((error as Error).message).toContain('합성 저장 오류')
  })

  it('요청 단계 오류는 키를 치환한 새 오류로 바꾸고 cause를 붙이지 않으며 저장하지 않는다', async () => {
    const { entries, sink } = capturingSink()
    async function fetchImpl(): Promise<Response> {
      throw new TypeError(`Headers.append: "${API_KEY}" is an invalid header value.`)
    }
    const client = new YouTubeDiscoveryClient(API_KEY, sink, fetchImpl)

    const error = await client
      .searchChannels(DISCOVERY_SEARCH_DEFAULTS)
      .catch((caught: Error) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(RawLogSaveError)
    expect((error as Error).message).toContain('요청 단계')
    expect((error as Error).message).toContain('"[REDACTED]" is an invalid header value')
    expect((error as Error).cause).toBeUndefined()
    expect(entries).toHaveLength(0)
  })

  it.each(['', 'bad key', 'badékey'])(
    '헤더에 넣을 수 없는 키(%j)는 생성 시점에 키 원문 없이 거절한다',
    (badKey) => {
      expect(() => new YouTubeDiscoveryClient(badKey, noopSink, fetch)).toThrow(
        'YouTube API 키 형식이 올바르지 않습니다(공백·제어문자·비ASCII 불가, 값은 출력하지 않음).',
      )
    },
  )
})

describe('playlistItems 항목 → 최근 영상(toRecentVideo)', () => {
  it('영상 게시일·medium 썸네일을 우선하고, 빈 제목은 대체 문구로 채운다', () => {
    expect(
      toRecentVideo({
        snippet: {
          title: '',
          publishedAt: '2026-01-01T00:00:00Z',
          thumbnails: {
            default: { url: 'https://example.invalid/d.jpg' },
            medium: { url: 'https://example.invalid/m.jpg' },
          },
        },
        contentDetails: { videoId: 'vsyn1', videoPublishedAt: '2026-11-30T00:00:00Z' },
      }),
    ).toEqual({
      videoId: 'vsyn1',
      title: '(제목 없음)',
      description: '',
      publishedAt: '2026-11-30T00:00:00Z',
      thumbnailUrl: 'https://example.invalid/m.jpg',
    })
  })

  it('videoId가 없으면 null을 돌려준다', () => {
    expect(toRecentVideo({ snippet: { title: '합성' } })).toBeNull()
  })
})

describe('videos.list 항목 → 수집 시점 통계(toVideoFacts)', () => {
  const fetchedAt = new Date('2026-12-15T09:00:00.000Z')

  it('문자열이 아닌 통계 값은 그 칸만 null로 둔다', () => {
    const item = {
      id: 'Stat_vid-01',
      statistics: { viewCount: 12, likeCount: '3' },
    } as unknown as YouTubeVideo
    expect(toVideoFacts([item], fetchedAt).get('Stat_vid-01')?.stats).toEqual({
      viewCount: null,
      likeCount: 3n,
      commentCount: null,
      fetchedAt,
    })
  })

  it('PG bigint 범위를 넘는 통계 값은 그 칸만 null로 둔다', () => {
    const item = { id: 'Stat_vid-02', statistics: { viewCount: '9223372036854775808' } }
    expect(toVideoFacts([item], fetchedAt).get('Stat_vid-02')?.stats.viewCount).toBeNull()
  })
})

function capturingSink() {
  const entries: RawLogEntry[] = []
  const sink: RawLogSink = {
    save: async (entry) => {
      entries.push(entry)
    },
  }
  return { entries, sink }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function brokenBody(): ReadableStream {
  return new ReadableStream({
    start(controller) {
      controller.error(new Error(`합성 스트림 오류 ${API_KEY}`))
    },
  })
}
