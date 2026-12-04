import { Module } from '@nestjs/common'
import { DiscoveryController } from './discovery.controller.js'
import { DiscoveryService } from './discovery.service.js'
import { YouTubeSampleClient } from './infra/youtube-sample.client.js'

@Module({
  controllers: [DiscoveryController],
  providers: [DiscoveryService, YouTubeSampleClient],
})
export class DiscoveryModule {}
