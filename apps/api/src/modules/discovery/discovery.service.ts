import type { DiscoveryPreviewResponse } from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import { evaluateChannel } from './domain/channel-filter.js'
import { YouTubeSampleClient } from './infra/youtube-sample.client.js'

@Injectable()
export class DiscoveryService {
  constructor(@Inject(YouTubeSampleClient) private readonly sampleClient: YouTubeSampleClient) {}

  async preview(): Promise<DiscoveryPreviewResponse> {
    const sample = await this.sampleClient.loadChannels()
    const uploads = await this.sampleClient.loadRecentUploads()
    // REJECT 채널은 이전 파일에 영상이 남아 있어도 항상 빈 배열
    const channels = sample.channels.map((channel) => {
      const evaluation = evaluateChannel(channel)
      const recentVideos = evaluation.decision === 'reject' ? [] : (uploads.get(channel.id) ?? [])
      return { ...evaluation, recentVideos }
    })

    const summary = { total: channels.length, pass: 0, review: 0, reject: 0 }
    for (const channel of channels) summary[channel.decision] += 1

    return {
      ruleVersion: 'v1',
      evaluatedAt: new Date().toISOString(),
      totalSearchItems: sample.totalSearchItems,
      uniqueChannelCount: channels.length + sample.missingChannelIds.length,
      duplicateChannelCount: sample.duplicateChannelCount,
      missingChannelIds: sample.missingChannelIds,
      summary,
      channels,
    }
  }
}
