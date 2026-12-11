import { Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { createYouTubeClient, YOUTUBE_CLIENT_FACTORY } from './client/youtube-discovery.client.js'
import { DiscoveryController } from './discovery.controller.js'
import { DiscoveryService, DiscoveryVideoService } from './discovery.service.js'
import { DiscoveryRepository } from './repository/discovery.repository.js'
import { YouTubeRawLogRepository } from './repository/youtube-raw-log.repository.js'

/**
 * 수집 영상 조회(Postgres만, YouTube 설정·Mongo 없음). 다른 기능에는 DiscoveryVideoService를 공개한다
 * (pipeline이 요약 잡 입력·관리자 잡 목록의 영상 제목을 읽는다). 저장소는 DiscoveryModule도 이 모듈에서 받아 인스턴스가 하나다.
 */
@Module({
  providers: [DiscoveryVideoService, DiscoveryRepository],
  exports: [DiscoveryVideoService, DiscoveryRepository],
})
export class DiscoveryVideoModule {}

// DB 토큰은 전역 DatabaseModule, MongoClient는 전역 MongoModule이 제공한다
@Module({
  imports: [ApiConfigModule.forFeature('youtube'), DiscoveryVideoModule],
  controllers: [DiscoveryController],
  providers: [
    DiscoveryService,
    YouTubeRawLogRepository,
    { provide: YOUTUBE_CLIENT_FACTORY, useValue: createYouTubeClient },
  ],
})
export class DiscoveryModule {}
