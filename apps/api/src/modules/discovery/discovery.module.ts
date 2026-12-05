import { Module } from '@nestjs/common'
import { type Database, DB } from '../../common/database/database.module.js'
import { DiscoveryController } from './discovery.controller.js'
import { DiscoveryService } from './discovery.service.js'
import { DiscoveryRepository } from './infra/discovery.repository.js'

@Module({
  controllers: [DiscoveryController],
  providers: [
    DiscoveryService,
    // 리포지토리는 스크립트도 쓰는 데코레이터 없는 클래스라 팩토리로 등록한다
    {
      provide: DiscoveryRepository,
      inject: [DB],
      useFactory: (db: Database) => new DiscoveryRepository(db),
    },
  ],
})
export class DiscoveryModule {}
