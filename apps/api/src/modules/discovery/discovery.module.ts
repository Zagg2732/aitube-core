import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { createYouTubeClient, YOUTUBE_CLIENT_FACTORY } from './client/youtube-discovery.client.js'
import { DiscoveryController } from './discovery.controller.js'
import { DiscoveryService } from './discovery.service.js'
import { DiscoveryRepository } from './repository/discovery.repository.js'
import { YouTubeRawLogRepository } from './repository/youtube-raw-log.repository.js'

// DB 토큰은 전역 DatabaseModule, MongoClient는 전역 MongoModule이 제공한다
@Module({
  imports: [ApiConfigModule.forFeature('youtube')],
  controllers: [DiscoveryController],
  providers: [
    DiscoveryService,
    DiscoveryRepository,
    YouTubeRawLogRepository,
    { provide: YOUTUBE_CLIENT_FACTORY, useValue: createYouTubeClient },
  ],
})
export class DiscoveryModule {}
