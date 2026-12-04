// YouTube Data API v3 응답 중 실제로 쓰는 필드만 정의한다.

export interface YouTubeSearchItem {
  id?: { channelId?: string }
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
