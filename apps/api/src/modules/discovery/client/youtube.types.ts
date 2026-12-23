// YouTube Data API v3 응답 중 실제로 쓰는 필드만 정의한다.

export interface YouTubeSearchItem {
  id?: { channelId?: string }
}

/** playlistItems.list 썸네일 1개(default·medium·high·standard·maxres·shortsAspectRatio 공통) */
export interface YouTubeThumbnail {
  url?: string
  width?: number
  height?: number
}

export interface YouTubePlaylistItem {
  id?: string
  snippet?: {
    publishedAt?: string
    channelId?: string
    title?: string
    description?: string
    thumbnails?: Record<string, YouTubeThumbnail | undefined>
    channelTitle?: string
    playlistId?: string
    position?: number
    resourceId?: { videoId?: string }
    videoOwnerChannelTitle?: string
    videoOwnerChannelId?: string
  }
  contentDetails?: { videoId?: string; videoPublishedAt?: string }
  status?: { privacyStatus?: string }
}

export interface YouTubeChannel {
  id: string
  snippet?: {
    title?: string
    description?: string
    customUrl?: string
    publishedAt?: string
    country?: string
    defaultLanguage?: string
    thumbnails?: { default?: { url?: string }; high?: { url?: string } }
  }
  contentDetails?: { relatedPlaylists?: { uploads?: string } }
  statistics?: {
    subscriberCount?: string
    hiddenSubscriberCount?: boolean
    videoCount?: string
    viewCount?: string
  }
}

/** videos.list 항목(승인 채널 수집의 길이·방송 상태 판정과 수집 시점 통계) */
export interface YouTubeVideo {
  id?: string
  snippet?: { liveBroadcastContent?: string }
  contentDetails?: { duration?: string }
  /** 숫자는 문자열로 온다. 채널이 숨긴 값(좋아요 등)은 키가 없다 */
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }
}
