import 'reflect-metadata'
import { Module, ValidationPipe } from '@nestjs/common'
import { APP_PIPE } from '@nestjs/core'
import { AppController } from './app.controller.js'
import { AppService } from './app.service.js'
import { DatabaseModule } from './common/database/database.module.js'
import { MongoModule } from './common/mongo/mongo.module.js'
import { DiscoveryModule } from './modules/discovery/discovery.module.js'
import { HealthModule } from './modules/health/health.module.js'

@Module({
  imports: [DatabaseModule, MongoModule, HealthModule, DiscoveryModule],
  controllers: [AppController],
  providers: [
    AppService,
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
