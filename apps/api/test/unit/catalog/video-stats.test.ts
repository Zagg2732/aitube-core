import { describe, expect, it, vi } from 'vitest'
import { YouTubeVideoStatsClient } from '../../../src/modules/catalog/client/youtube-video-stats.client.js'
import {
  getVideoStatsDelayMs,
  splitVideoStatsBatches,
  VIDEO_STATS_INTERVAL_MS,
} from '../../../src/modules/catalog/domain/video-stats.js'

const firstId = 'Stats_vid01'
const secondId = 'Stats_vid02'
const now = new Date('2026-12-10T12:00:00.000Z')

describe('영상 통계 묶음', () => {
  it('영상 ID를 순서대로 최대 50개씩 나누며 빈 묶음을 만들지 않는다', () => {
    const ids = Array.from({ length: 101 }, (_, index) => `Stats_${String(index).padStart(5, '0')}`)
    const batches = splitVideoStatsBatches(ids)
    expect(batches.map((batch) => batch.length)).toEqual([50, 50, 1])
    expect(batches.flat()).toEqual(ids)
    expect(splitVideoStatsBatches([])).toEqual([])
  })
})

describe('YouTube 통계 응답', () => {
  it('statistics만 요청하고 숨김 좋아요는 null, 빠진 요청 ID는 누락으로 분류한다', async () => {
    const request = vi.fn<typeof fetch>(async () =>
      Response.json({
        items: [{ id: firstId, statistics: { viewCount: '5000000000', commentCount: '0' } }],
      }),
    )
    const client = new YouTubeVideoStatsClient(
      'synthetic-api-key',
      { save: async () => {} },
      request,
    )

    const batch = await client.fetchVideoStats([firstId, secondId])
    const url = new URL(String(request.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/youtube/v3/videos')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      part: 'statistics',
      id: `${firstId},${secondId}`,
    })
    expect(batch).toEqual({
      samples: [{ videoId: firstId, viewCount: 5_000_000_000n, likeCount: null, commentCount: 0n }],
      missingIds: [secondId],
      fetchedAt: expect.any(Date),
    })
  })

  it('items가 생략된 정상 응답은 모든 요청 ID를 누락으로 분류한다', async () => {
    const client = new YouTubeVideoStatsClient(
      'synthetic-api-key',
      { save: async () => {} },
      async () => Response.json({ kind: 'youtube#videoListResponse' }),
    )
    await expect(client.fetchVideoStats([firstId, secondId])).resolves.toMatchObject({
      samples: [],
      missingIds: [firstId, secondId],
    })
  })

  it('응답 항목의 조회수가 손상되면 해당 묶음을 실패시킨다', async () => {
    const client = new YouTubeVideoStatsClient(
      'synthetic-api-key',
      { save: async () => {} },
      async () => Response.json({ items: [{ id: firstId, statistics: { viewCount: '1e3' } }] }),
    )
    await expect(client.fetchVideoStats([firstId])).rejects.toThrow('통계 응답 형식')
  })
})

describe('영상 통계 주기', () => {
  it.each([
    ['첫 실행', null, null, 0],
    ['최근 성공', new Date(now.getTime() - VIDEO_STATS_INTERVAL_MS + 1), null, 1],
    ['성공 후 12시간 경과', new Date(now.getTime() - VIDEO_STATS_INTERVAL_MS), null, 0],
    ['오래된 성공 이후 더 최근의 실패', new Date(0), now, VIDEO_STATS_INTERVAL_MS],
  ] as const)(
    '%s이면 다음 실행까지 남은 밀리초를 계산한다',
    (_label, lastSucceededAt, lastFailedAt, expected) => {
      expect(getVideoStatsDelayMs({ lastSucceededAt, lastFailedAt }, now)).toBe(expected)
    },
  )
})
