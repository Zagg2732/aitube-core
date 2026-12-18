import { type RawLogSink, YouTubeListClient } from '../../../common/youtube/youtube-list.client.js'
import type { VideoStatsBatch } from '../domain/video-stats.js'

export type VideoStatsClientFactory = (
  apiKey: string,
  sink: RawLogSink,
) => Pick<YouTubeVideoStatsClient, 'fetchVideoStats'>

const COUNT_PATTERN = /^[0-9]{1,19}$/
const MAX_PG_BIGINT = 9_223_372_036_854_775_807n
const VIDEO_STATS_TIMEOUT_MS = 30_000
export const VIDEO_STATS_CLIENT_FACTORY = Symbol('VIDEO_STATS_CLIENT_FACTORY')

export class YouTubeVideoStatsClient extends YouTubeListClient {
  async fetchVideoStats(videoIds: readonly string[]): Promise<VideoStatsBatch> {
    const { data: body, fetchedAt } = await this.fetchList<unknown>(
      'videos',
      { part: 'statistics', id: videoIds.join(',') },
      AbortSignal.timeout(VIDEO_STATS_TIMEOUT_MS),
    )
    return parseVideoStats(body, videoIds, fetchedAt)
  }
}

export function createVideoStatsClient(apiKey: string, sink: RawLogSink): YouTubeVideoStatsClient {
  return new YouTubeVideoStatsClient(apiKey, sink)
}

function parseVideoStats(
  body: unknown,
  videoIds: readonly string[],
  fetchedAt: Date,
): VideoStatsBatch {
  const response = readRecord(body)
  const items = response.items === undefined ? [] : response.items
  if (!Array.isArray(items)) throw invalidStatistics()

  const missingIds = new Set(videoIds)
  const samples = []
  for (const item of items as unknown[]) {
    const { id, statistics } = readRecord(item)
    if (typeof id !== 'string') throw invalidStatistics()
    if (!missingIds.delete(id)) continue

    const { viewCount, likeCount, commentCount } = readRecord(statistics)
    samples.push({
      videoId: id,
      viewCount: parseCount(viewCount),
      likeCount: likeCount === undefined ? null : parseCount(likeCount),
      commentCount: commentCount === undefined ? null : parseCount(commentCount),
    })
  }
  return { samples, missingIds: [...missingIds], fetchedAt }
}

function readRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidStatistics()
  }
  return value as Record<string, unknown>
}

function parseCount(value: unknown): bigint {
  if (typeof value !== 'string' || !COUNT_PATTERN.test(value)) throw invalidStatistics()
  const count = BigInt(value)
  if (count > MAX_PG_BIGINT) throw invalidStatistics()
  return count
}

function invalidStatistics(): Error {
  return new Error('YouTube videos.list 통계 응답 형식이 올바르지 않습니다.')
}
