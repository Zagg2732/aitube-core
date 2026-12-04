import 'reflect-metadata'
import { Module } from '@nestjs/common'
import { AppController } from './app.controller.js'
import { AppService } from './app.service.js'
import { DiscoveryModule } from './modules/discovery/discovery.module.js'
import { HealthModule } from './modules/health/health.module.js'

@Module({
  imports: [HealthModule, DiscoveryModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
