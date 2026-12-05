import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { databaseUrl } from './database-url.js'

/** Drizzle 인스턴스 DI 토큰: `@Inject(DB) db: Database` */
export const DB = Symbol('DB')
export type Database = NodePgDatabase

const POOL = Symbol('PG_POOL')

/**
 * 앱 전체가 공유하는 pg.Pool 1개와 Drizzle 인스턴스.
 * Pool은 첫 쿼리 때 연결하므로 앱 부팅에 DB가 필요하지 않다.
 */
@Global()
@Module({
  providers: [
    { provide: POOL, useFactory: () => new pg.Pool({ connectionString: databaseUrl() }) },
    { provide: DB, inject: [POOL], useFactory: (pool: pg.Pool): Database => drizzle(pool) },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end()
  }
}
