import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common'
import { MongoClient } from 'mongodb'
import { mongoUrl } from './mongo-url.js'

/** MongoClient DI 토큰: `@Inject(MONGO_CLIENT) client: MongoClient` */
export const MONGO_CLIENT = Symbol('MONGO_CLIENT')
/** 접속 URI DI 토큰. 오류 메시지에서 자격 증명을 지울 때 쓴다(출력 금지). */
export const MONGO_URI = Symbol('MONGO_URI')

/**
 * 앱 전체가 공유하는 MongoClient 1개.
 * 부팅 때 연결하지 않는다(HTTP 서버는 Mongo 없이 뜬다). 연결은 쓰는 쪽이 필요할 때 명시적으로 한다.
 */
@Global()
@Module({
  providers: [
    { provide: MONGO_URI, useFactory: mongoUrl },
    {
      provide: MONGO_CLIENT,
      inject: [MONGO_URI],
      useFactory: (uri: string) => new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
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
