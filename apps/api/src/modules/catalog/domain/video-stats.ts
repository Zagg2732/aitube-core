export interface VideoStatsSample {
  videoId: string
  viewCount: bigint
  likeCount: bigint | null
  commentCount: bigint | null
}

export interface VideoStatsBatch {
  samples: VideoStatsSample[]
  missingIds: string[]
  fetchedAt: Date
}

export interface VideoStatsSchedule {
  lastSucceededAt: Date | null
  lastFailedAt: Date | null
}

export const VIDEO_STATS_INTERVAL_MS = 43_200_000
const VIDEO_STATS_BATCH_SIZE = 50

export function splitVideoStatsBatches(videoIds: readonly string[]): string[][] {
  const batches: string[][] = []
  for (let offset = 0; offset < videoIds.length; offset += VIDEO_STATS_BATCH_SIZE) {
    batches.push(videoIds.slice(offset, offset + VIDEO_STATS_BATCH_SIZE))
  }
  return batches
}

export function getVideoStatsDelayMs(schedule: VideoStatsSchedule, now: Date): number {
  const lastRun = schedule.lastFailedAt ?? schedule.lastSucceededAt
  if (lastRun === null) return 0
  return Math.max(0, lastRun.getTime() + VIDEO_STATS_INTERVAL_MS - now.getTime())
}
