import { Inject, Injectable } from '@nestjs/common'
import { evaluateChannel } from './domain/channel-filter.js'
import type { DiscoveryPreviewResponse } from './dto/discovery.contract.js'
import { YouTubeSampleClient } from './infra/youtube-sample.client.js'

@Injectable()
export class DiscoveryService {
  constructor(@Inject(YouTubeSampleClient) private readonly sampleClient: YouTubeSampleClient) {}

  async preview(): Promise<DiscoveryPreviewResponse> {
    const sample = await this.sampleClient.loadChannels()
    const channels = sample.channels.map(evaluateChannel)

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
