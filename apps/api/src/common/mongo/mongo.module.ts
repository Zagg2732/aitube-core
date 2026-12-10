import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common'
import { MongoClient } from 'mongodb'
import type { MongoConfig } from '../config/api-config.js'
import { ApiConfigModule, MONGO_CONFIG } from '../config/api-config.module.js'

/** MongoClient DI 토큰: `@Inject(MONGO_CLIENT) client: MongoClient` */
export const MONGO_CLIENT = Symbol('MONGO_CLIENT')
/** 접속 URI DI 토큰. 오류 메시지에서 자격 증명을 지울 때 쓴다(출력 금지). */
export const MONGO_URI = Symbol('MONGO_URI')
/** 서버 선택 대기 상한: 닿지 않는 Mongo에서 명령이 오래 매달리지 않게 한다 */
const SERVER_SELECTION_TIMEOUT_MS = 5000

/**
 * 앱 전체가 공유하는 MongoClient 1개.
 * 연결은 쓰는 쪽이 필요할 때 명시적으로 한다.
 */
@Global()
@Module({
  imports: [ApiConfigModule.forFeature('mongo')],
  providers: [
    { provide: MONGO_URI, inject: [MONGO_CONFIG], useFactory: (config: MongoConfig) => config.uri },
    {
      provide: MONGO_CLIENT,
      inject: [MONGO_URI],
      useFactory: (uri: string) =>
        new MongoClient(uri, { serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS }),
    },
  ],
  exports: [MONGO_CLIENT, MONGO_URI],
})
export class MongoModule implements OnApplicationShutdown {
  constructor(@Inject(MONGO_CLIENT) private readonly client: MongoClient) {}

  async onApplicationShutdown(): Promise<void> {
    await this.client.close()
  }
}
