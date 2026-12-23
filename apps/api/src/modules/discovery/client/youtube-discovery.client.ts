import type { DiscoverySearchRequest, RecentVideo } from '@aitube/contracts'
import { type RawLogSink, YouTubeListClient } from '../../../common/youtube/youtube-list.client.js'
import {
  parseIsoDuration,
  type UploadEntry,
  type VideoFacts,
} from '../domain/channel-collection.js'
import type { ChannelReference } from '../domain/channel-reference.js'
import type {
  YouTubeChannel,
  YouTubePlaylistItem,
  YouTubeSearchItem,
  YouTubeVideo,
} from './youtube.types.js'

/** list 응답 원형(가공 전 본문 전체). 다음 페이지가 있으면 nextPageToken */
export interface YouTubeListResponse<T> {
  items: T[]
  nextPageToken?: string
}

/**
 * 원본 저장을 마친 응답 + 그 원본 문서의 fetchedAt(요청 시작 시각).
 * 가공 데이터의 last_fetched_at에 이 값을 그대로 써서 PG 행과 Mongo 원본을 같은 시각으로 대응시킨다.
 */
interface FetchedResponse<T> {
  data: T
  fetchedAt: Date
}

export type FetchedList<T> = FetchedResponse<YouTubeListResponse<T>>

interface FetchedChannel {
  channel: YouTubeChannel | null
  fetchedAt: Date
}

/**
 * 명령 실행 시점에 API 키로 클라이언트를 만드는 팩토리(DI 토큰 YOUTUBE_CLIENT_FACTORY).
 * 키는 HTTP 부팅에 필요 없으므로 provider 생성 때가 아니라 수집 명령이 시작할 때 읽는다. 테스트는 가짜로 바꾼다.
 */
export type YouTubeClientFactory = (
  apiKey: string,
  sink: RawLogSink,
) => Pick<
  YouTubeDiscoveryClient,
  | 'searchChannels'
  | 'getChannels'
  | 'findChannel'
  | 'getRecentUploads'
  | 'listUploadsPage'
  | 'getVideos'
>

export const YOUTUBE_CLIENT_FACTORY = Symbol('YOUTUBE_CLIENT_FACTORY')

const CHANNEL_PARTS = 'snippet,statistics,contentDetails'
/** search.list·channels.list 한 페이지 최대 건수 */
const SEARCH_PAGE_SIZE = '50'
/** 최근 업로드는 1페이지 10편만 본다 */
const RECENT_UPLOADS_PAGE_SIZE = '10'
/** 승인 채널 수집: playlistItems.list·videos.list 한 번의 최대 건수 */
const COLLECTION_PAGE_SIZE = '50'
const UNTITLED_VIDEO = '(제목 없음)'
/** videos.list 통계 숫자(10진 문자열)와 PG bigint 상한 */
const STAT_COUNT_PATTERN = /^[0-9]{1,19}$/
const MAX_PG_BIGINT = 9_223_372_036_854_775_807n

export class YouTubeDiscoveryClient extends YouTubeListClient {
  /** 1페이지(최대 50건)만 가져온다. nextPageToken은 따라가지 않는다. */
  searchChannels({
    query,
    order,
    regionCode,
    relevanceLanguage,
    topicId,
    pageToken,
  }: DiscoverySearchRequest): Promise<FetchedList<YouTubeSearchItem>> {
    return this.fetchList('search', {
      part: 'snippet',
      type: 'channel',
      order,
      regionCode,
      relevanceLanguage,
      ...(topicId === null ? {} : { topicId }),
      ...(pageToken === undefined ? {} : { pageToken }),
      maxResults: SEARCH_PAGE_SIZE,
      q: query,
    })
  }

  /** 검색 1페이지의 채널 ID(최대 50개)를 1회 호출로 조회한다. */
  getChannels(ids: readonly string[]): Promise<FetchedList<YouTubeChannel>> {
    return this.fetchList('channels', { part: CHANNEL_PARTS, id: ids.join(',') })
  }

  async findChannel(reference: ChannelReference): Promise<FetchedChannel> {
    const { data, fetchedAt } = await this.fetchList<{ items?: YouTubeChannel[] }>('channels', {
      part: CHANNEL_PARTS,
      ...reference,
    })
    return { channel: data.items?.[0] ?? null, fetchedAt }
  }

  /** 업로드 재생목록의 최근 10편 1페이지만 가져온다. nextPageToken은 따라가지 않는다. */
  getRecentUploads(playlistId: string): Promise<FetchedList<YouTubePlaylistItem>> {
    return this.fetchList('playlistItems', {
      part: 'id,snippet,contentDetails,status',
      playlistId,
      maxResults: RECENT_UPLOADS_PAGE_SIZE,
    })
  }

  /** 승인 채널 수집: 업로드 재생목록 한 페이지(최대 50편, 최신순). 다음 페이지는 pageToken으로 */
  listUploadsPage(
    playlistId: string,
    pageToken?: string,
  ): Promise<FetchedList<YouTubePlaylistItem>> {
    return this.fetchList('playlistItems', {
      part: 'snippet,contentDetails',
      playlistId,
      maxResults: COLLECTION_PAGE_SIZE,
      ...(pageToken === undefined ? {} : { pageToken }),
    })
  }

  /** 승인 채널 수집: 영상 상세(길이·방송 상태·통계) 최대 50편을 1회 호출로(part를 늘려도 1 unit). 삭제·비공개 영상은 응답에 없다 */
  getVideos(ids: readonly string[]): Promise<FetchedList<YouTubeVideo>> {
    return this.fetchList('videos', {
      part: 'snippet,contentDetails,statistics',
      id: ids.join(','),
      maxResults: COLLECTION_PAGE_SIZE,
    })
  }
}

export function createYouTubeClient(apiKey: string, sink: RawLogSink): YouTubeDiscoveryClient {
  return new YouTubeDiscoveryClient(apiKey, sink)
}

/**
 * playlistItems 항목 1개 → 최근 영상 1편(videoId 없으면 null).
 * 게시일은 영상 게시일(videoPublishedAt) 우선, 썸네일은 medium ?? default.
 */
export function toRecentVideo(item: YouTubePlaylistItem): RecentVideo | null {
  const videoId = item.contentDetails?.videoId
  if (!videoId) return null
  const snippet = item.snippet
  return {
    videoId,
    title: snippet?.title || UNTITLED_VIDEO,
    description: snippet?.description ?? '',
    publishedAt: item.contentDetails?.videoPublishedAt ?? snippet?.publishedAt ?? null,
    thumbnailUrl: snippet?.thumbnails?.medium?.url ?? snippet?.thumbnails?.default?.url ?? null,
  }
}

/**
 * 승인 채널 수집: playlistItems 항목 1개 → 후보 영상. 영상 ID나 영상 게시 시각(videoPublishedAt)이 없으면 null
 * (비공개·삭제 영상은 게시 시각이 오지 않는다). 썸네일은 medium ?? default
 */
export function toUploadEntry(item: YouTubePlaylistItem): UploadEntry | null {
  const videoId = item.contentDetails?.videoId
  const publishedAt = item.contentDetails?.videoPublishedAt
  if (!videoId || !publishedAt) return null
  const snippet = item.snippet
  return {
    videoId,
    publishedAt: new Date(publishedAt),
    title: snippet?.title || UNTITLED_VIDEO,
    description: snippet?.description ?? '',
    thumbnailUrl: snippet?.thumbnails?.medium?.url ?? snippet?.thumbnails?.default?.url ?? null,
  }
}

/**
 * 승인 채널 수집: videos.list 항목 → 영상 ID별 길이(초, 형식이 다르면 null)·방송 상태·수집 시점 통계.
 * fetchedAt은 그 응답의 원본 문서 시각(통계의 수집 시각)
 */
export function toVideoFacts(
  items: readonly YouTubeVideo[],
  fetchedAt: Date,
): Map<string, VideoFacts> {
  const facts = new Map<string, VideoFacts>()
  for (const item of items) {
    if (!item.id) continue
    const duration = item.contentDetails?.duration
    const statistics = item.statistics
    facts.set(item.id, {
      durationSeconds: duration === undefined ? null : parseIsoDuration(duration),
      liveBroadcastContent: item.snippet?.liveBroadcastContent ?? null,
      stats: {
        viewCount: parseStatCount(statistics?.viewCount),
        likeCount: parseStatCount(statistics?.likeCount),
        commentCount: parseStatCount(statistics?.commentCount),
        fetchedAt,
      },
    })
  }
  return facts
}

/** 통계 숫자 문자열 → bigint. 숨긴 값(키 없음), 10진 문자열이 아닌 값, PG bigint 범위 밖은 null */
function parseStatCount(value: unknown): bigint | null {
  if (typeof value !== 'string' || !STAT_COUNT_PATTERN.test(value)) return null
  const count = BigInt(value)
  return count > MAX_PG_BIGINT ? null : count
}
