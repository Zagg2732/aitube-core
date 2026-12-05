import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import { DiscoveryRepository } from './infra/discovery.repository.js'

const iso = (value: Date | null) => value?.toISOString() ?? null

@Injectable()
export class DiscoveryService {
  constructor(@Inject(DiscoveryRepository) private readonly repository: DiscoveryRepository) {}

  /** 저장된 발굴 후보를 응답 계약 모양으로 바꾼다(시각은 ISO 문자열, 내부 관리 컬럼은 싣지 않음). */
  async preview(): Promise<DiscoveryPreviewResponse> {
    const { channels, summary } = await this.repository.loadPreview()
    return {
      summary,
      channels: channels.map((channel) => ({
        channelId: channel.channelId,
        title: channel.title,
        customUrl: channel.customUrl,
        thumbnailUrl: channel.thumbnailUrl,
        description: channel.description,
        publishedAt: iso(channel.publishedAt),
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
        evaluatedAt: channel.evaluatedAt.toISOString(),
        lastFetchedAt: channel.lastFetchedAt.toISOString(),
        // REJECT 채널은 저장된 영상이 있어도 항상 빈 배열
        recentVideos:
          channel.decision === 'reject'
            ? []
            : channel.recentVideos.map((video) => ({
                videoId: video.videoId,
                title: video.title,
                description: video.description,
                publishedAt: iso(video.publishedAt),
                thumbnailUrl: video.thumbnailUrl,
              })),
      })),
    }
  }
}
