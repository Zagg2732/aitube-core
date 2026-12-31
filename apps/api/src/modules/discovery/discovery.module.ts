import { setTimeout as delay } from 'node:timers/promises'
import { Module } from '@nestjs/common'
import { YouTubeModule } from '../../common/youtube/youtube.module.js'
import { createYouTubeClient, YOUTUBE_CLIENT_FACTORY } from './client/youtube-discovery.client.js'
import { DiscoveryController } from './discovery.controller.js'
import {
  COLLECTION_SLEEP,
  DiscoveryCollectionReportService,
  DiscoveryCollectionService,
  DiscoveryService,
  DiscoveryVideoService,
} from './discovery.service.js'
import { ChannelCollectionRepository } from './repository/channel-collection.repository.js'
import { DiscoveryRepository } from './repository/discovery.repository.js'

/**
 * 수집 영상·승인 채널 조회(Postgres만, YouTube 설정·Mongo 없음). 다른 기능에는 DiscoveryVideoService를 공개한다
 * (pipeline이 요약 잡 입력·관리자 잡 목록의 영상 제목과 승인 채널 목록을 읽는다). 저장소는 DiscoveryModule도 이 모듈에서 받아 인스턴스가 하나다.
 */
@Module({
  providers: [DiscoveryVideoService, DiscoveryRepository],
  exports: [DiscoveryVideoService, DiscoveryRepository],
})
export class DiscoveryVideoModule {}

@Module({
  imports: [YouTubeModule],
  providers: [{ provide: YOUTUBE_CLIENT_FACTORY, useValue: createYouTubeClient }],
  exports: [YouTubeModule, YOUTUBE_CLIENT_FACTORY],
})
class DiscoveryYouTubeModule {}

/**
 * 채널 수집 기능의 discovery 단계(pipeline PipelineChannelCollectionModule이 import한다). YouTube 키는 실행 시점에 읽고
 * (없으면 api_key_missing), 원본 로그 Mongo는 실행 때 연결한다. DB 토큰은 전역 DatabaseModule, MongoClient는 전역 MongoModule이 제공한다
 */
@Module({
  imports: [DiscoveryYouTubeModule, DiscoveryVideoModule],
  providers: [
    DiscoveryCollectionService,
    ChannelCollectionRepository,
    { provide: COLLECTION_SLEEP, useValue: delay },
  ],
  exports: [DiscoveryCollectionService],
})
export class DiscoveryCollectionModule {}

/** 수집 기록 읽기(일일 요약: pipeline 회차 판정·ops 새 영상 수). Postgres만(YouTube 설정·Mongo 없음) */
@Module({
  providers: [DiscoveryCollectionReportService, ChannelCollectionRepository],
  exports: [DiscoveryCollectionReportService],
})
export class DiscoveryCollectionReportModule {}

// DB 토큰은 전역 DatabaseModule, MongoClient는 전역 MongoModule이 제공한다
@Module({
  imports: [DiscoveryYouTubeModule, DiscoveryVideoModule],
  controllers: [DiscoveryController],
  providers: [DiscoveryService],
})
export class DiscoveryModule {}
