import 'reflect-metadata'
import { Module, ValidationPipe } from '@nestjs/common'
import { APP_PIPE } from '@nestjs/core'
import { ApiConfigModule } from './common/config/api-config.module.js'
import { DatabaseModule } from './common/database/database.module.js'
import { API_SERVICE_NAME, JOBS_SERVICE_NAME } from './common/logging/log-format.js'
import { createLoggingModule } from './common/logging/logging.module.js'
import { MongoModule } from './common/mongo/mongo.module.js'
import { AdminAuthModule } from './modules/admin-auth/admin-auth.module.js'
import { CatalogModule, CatalogStatsSchedulerModule } from './modules/catalog/catalog.module.js'
import { DiscoveryModule } from './modules/discovery/discovery.module.js'
import { HealthModule } from './modules/health/health.module.js'
import { OpsDailySummarySchedulerModule, OpsModule } from './modules/ops/ops.module.js'
import {
  PipelineCollectionSchedulerModule,
  PipelineModule,
  PipelineRelayModule,
} from './modules/pipeline/pipeline.module.js'
import { SearchIndexSchedulerModule, SearchModule } from './modules/search/search.module.js'
import { StatusModule } from './modules/status/status.module.js'

/** ROLE=api(기본) HTTP 앱 조립: 인프라·기능 모듈과 전역 provider만 등록한다(라우트·업무 로직 없음). 공개 검색이 EMBEDDER_URL을, 운영 API(/ops/*)가 AUTOMATION_API_TOKEN을 읽는다 */
@Module({
  imports: [
    // HTTP 설정(HOST·PORT)은 main.ts가 app.get(HTTP_CONFIG)로 읽는다
    ApiConfigModule.forFeature('http'),
    createLoggingModule(API_SERVICE_NAME),
    DatabaseModule,
    MongoModule,
    StatusModule,
    HealthModule,
    AdminAuthModule,
    DiscoveryModule,
    PipelineModule,
    CatalogModule,
    SearchModule,
    OpsModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useFactory: () =>
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
        }),
    },
  ],
})
export class AppModule {}

/**
 * ROLE=jobs 조립: HTTP 없이 애플리케이션 컨텍스트로 띄워 outbox relay, 고아 잡 reconciler, 승인 5분 예약 실행기(채널 수집 기능 호출),
 * 공개 영상 통계 수집, 검색 색인 대조 실행기(EMBEDDER_URL 필수), 일일 요약 준비 알림 실행기(ops 원장)를 실행한다.
 * HTTP·관리자 설정을 만들지 않는다. 채널 수집과 영상 통계 수집의 Mongo(원본 로그)는 실행 때 연결한다.
 * DB 풀은 jobs 크기(DATABASE_POOL_MAX_JOBS)를 쓴다.
 */
@Module({
  imports: [
    createLoggingModule(JOBS_SERVICE_NAME),
    DatabaseModule,
    MongoModule,
    PipelineRelayModule,
    PipelineCollectionSchedulerModule,
    CatalogStatsSchedulerModule,
    SearchIndexSchedulerModule,
    OpsDailySummarySchedulerModule,
  ],
})
export class JobsAppModule {}
