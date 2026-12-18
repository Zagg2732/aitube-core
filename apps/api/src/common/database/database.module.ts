import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import type { DatabaseConfig } from '../config/api-config.js'
import { ApiConfigModule, DATABASE_CONFIG } from '../config/api-config.module.js'

export type Database = NodePgDatabase
export type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** Drizzle 인스턴스 DI 토큰: `@Inject(DB) db: Database` */
export const DB = Symbol('DB')

const POOL = Symbol('PG_POOL')

/**
 * 앱 전체가 공유하는 pg.Pool 1개와 Drizzle 인스턴스.
 * Pool은 첫 쿼리 때 연결함. 최대 연결 수는 역할(ROLE)별 설정을 따른다
 */
@Global()
@Module({
  imports: [ApiConfigModule.forFeature('database')],
  providers: [
    {
      provide: POOL,
      inject: [DATABASE_CONFIG],
      useFactory: (config: DatabaseConfig) =>
        new pg.Pool({ connectionString: config.url, max: config.poolMax }),
    },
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
