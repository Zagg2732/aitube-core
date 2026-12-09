import 'reflect-metadata'
import { Module, ValidationPipe } from '@nestjs/common'
import { APP_PIPE } from '@nestjs/core'
import { ApiConfigModule } from './common/config/api-config.module.js'
import { DatabaseModule } from './common/database/database.module.js'
import { MongoModule } from './common/mongo/mongo.module.js'
import { AdminAuthModule } from './modules/admin-auth/admin-auth.module.js'
import { DiscoveryModule } from './modules/discovery/discovery.module.js'
import { HealthModule } from './modules/health/health.module.js'
import { PipelineModule } from './modules/pipeline/pipeline.module.js'
import { StatusModule } from './modules/status/status.module.js'

/** HTTP 앱 조립: 인프라·기능 모듈과 전역 provider만 등록한다(라우트·업무 로직 없음). */
@Module({
  imports: [
    // HTTP 설정(HOST·PORT)은 main.ts가 app.get(HTTP_CONFIG)로 읽는다
    ApiConfigModule.forFeature('http'),
    DatabaseModule,
    MongoModule,
    StatusModule,
    HealthModule,
    AdminAuthModule,
    DiscoveryModule,
    PipelineModule,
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
