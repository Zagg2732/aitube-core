// discovery DB 행 ↔ 필터 입력·판정 결과·최근 영상 변환(순수 함수). 쿼리·트랜잭션은 discovery.repository.ts에 둔다.
import type {
  ChannelEvaluation,
  ChannelProfile,
  HumanReviewVerdict,
  RecentVideo,
} from '@aitube/contracts'
import type { ChannelInput } from '../domain/channel-filter.js'
import type { channelCandidates, channelVideos, humanLabels } from '../schema/discovery.schema.js'

/** 저장할 판정 1건: 필터 결과 + 규칙 버전·판정 시각 */
export interface EvaluatedChannel extends ChannelEvaluation {
  ruleVersion: string
  evaluatedAt: Date
}

export type ChannelRow = typeof channelCandidates.$inferSelect
export type VideoRow = typeof channelVideos.$inferSelect
export type HumanLabelRow = typeof humanLabels.$inferSelect
/** 현재 판정 행: 최신 기록이 판정 결과(승인·보류·거절)인 행 */
export type VerdictLabelRow = HumanLabelRow & { status: HumanReviewVerdict }

/** 판정 1건 → channel_candidates 행 값(channel_id 포함, 관리 컬럼 제외). 게시일 ISO 문자열은 Date로. */
export function toChannelValues(channel: EvaluatedChannel) {
  return {
    channelId: channel.channelId,
    title: channel.title,
    customUrl: channel.customUrl,
    thumbnailUrl: channel.thumbnailUrl,
    description: channel.description,
    publishedAt: toDate(channel.publishedAt),
    country: channel.country,
    defaultLanguage: channel.defaultLanguage,
    subscriberCount: channel.subscriberCount,
    hiddenSubscriberCount: channel.hiddenSubscriberCount,
    videoCount: channel.videoCount,
    viewCount: channel.viewCount,
    uploadsPlaylistId: channel.uploadsPlaylistId,
    decision: channel.decision,
    reasons: channel.reasons,
    signals: channel.signals,
    ruleVersion: channel.ruleVersion,
    evaluatedAt: channel.evaluatedAt,
  }
}

/**
 * 저장 컬럼 → evaluateChannel 입력. 필터가 읽는 필드는 모두 컬럼에 있다.
 * 썸네일은 이미 high ?? default로 고른 값 1개라 high 자리에 넣는다. 숫자는 API처럼 문자열로 되돌린다.
 */
export function toChannelInput(row: ChannelRow): ChannelInput {
  return {
    id: row.channelId,
    snippet: {
      title: row.title,
      description: row.description,
      customUrl: row.customUrl ?? undefined,
      publishedAt: row.publishedAt?.toISOString(),
      country: row.country ?? undefined,
      defaultLanguage: row.defaultLanguage ?? undefined,
      thumbnails: row.thumbnailUrl ? { high: { url: row.thumbnailUrl } } : undefined,
    },
    contentDetails: { relatedPlaylists: { uploads: row.uploadsPlaylistId ?? undefined } },
    statistics: {
      subscriberCount: row.subscriberCount?.toString(),
      hiddenSubscriberCount: row.hiddenSubscriberCount,
      videoCount: row.videoCount?.toString(),
      viewCount: row.viewCount?.toString(),
    },
  }
}

/** channel_candidates 행 → 채널 정보(승인 당시 사본·현재 값 공통 형태). 표시 필드만 옮긴다 */
export function toChannelProfile(row: ChannelRow): ChannelProfile {
  return {
    title: row.title,
    customUrl: row.customUrl,
    thumbnailUrl: row.thumbnailUrl,
    subscriberCount: row.subscriberCount,
    hiddenSubscriberCount: row.hiddenSubscriberCount,
    videoCount: row.videoCount,
    viewCount: row.viewCount,
    country: row.country,
    description: row.description,
    lastFetchedAt: row.lastFetchedAt.toISOString(),
  }
}

/** 채널의 최신 판정 기록 → 현재 판정. 기록이 없거나 최신이 심사 초기화(reset)면 판정 없음(null)과 같다 */
export function toCurrentVerdict(latest: HumanLabelRow | undefined): VerdictLabelRow | null {
  if (latest === undefined || latest.status === 'reset') return null
  return { ...latest, status: latest.status }
}

/** 최근 영상 1편 → channel_videos 갱신 값(video_id·channel_id·last_fetched_at 제외) */
export function toVideoValues(video: RecentVideo) {
  return {
    title: video.title,
    description: video.description,
    thumbnailUrl: video.thumbnailUrl,
    publishedAt: toDate(video.publishedAt),
  }
}

function toDate(value: string | null): Date | null {
  return value ? new Date(value) : null
}
