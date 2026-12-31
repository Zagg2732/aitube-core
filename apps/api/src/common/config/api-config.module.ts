import { type DynamicModule, type FactoryProvider, Module } from '@nestjs/common'
import {
  type AdminAuthConfig,
  type AutomationAuthConfig,
  type DatabaseConfig,
  type EmbedderConfig,
  type HttpConfig,
  type LeaseConfig,
  type MongoConfig,
  type QueryConcurrencyConfig,
  type ReconcileConfig,
  type RedisConfig,
  type RelayConfig,
  readAdminAuthConfig,
  readAutomationAuthConfig,
  readDatabaseConfig,
  readEmbedderConfig,
  readHttpConfig,
  readLeaseConfig,
  readMongoConfig,
  readQueryConcurrencyConfig,
  readReconcileConfig,
  readRedisConfig,
  readRelayConfig,
  readYouTubeConfig,
  type YouTubeConfig,
} from './api-config.js'

/** 타입 지정 설정 DI 토큰: `@Inject(DATABASE_CONFIG) config: DatabaseConfig` 등 */
export const HTTP_CONFIG = Symbol('HTTP_CONFIG')
export const DATABASE_CONFIG = Symbol('DATABASE_CONFIG')
export const MONGO_CONFIG = Symbol('MONGO_CONFIG')
export const YOUTUBE_CONFIG = Symbol('YOUTUBE_CONFIG')
export const ADMIN_AUTH_CONFIG = Symbol('ADMIN_AUTH_CONFIG')
export const AUTOMATION_AUTH_CONFIG = Symbol('AUTOMATION_AUTH_CONFIG')
export const REDIS_CONFIG = Symbol('REDIS_CONFIG')
export const RELAY_CONFIG = Symbol('RELAY_CONFIG')
export const LEASE_CONFIG = Symbol('LEASE_CONFIG')
export const RECONCILE_CONFIG = Symbol('RECONCILE_CONFIG')
export const EMBEDDER_CONFIG = Symbol('EMBEDDER_CONFIG')
export const QUERY_CONCURRENCY_CONFIG = Symbol('QUERY_CONCURRENCY_CONFIG')

const PROVIDERS = {
  http: { provide: HTTP_CONFIG, useFactory: (): HttpConfig => readHttpConfig() },
  database: { provide: DATABASE_CONFIG, useFactory: (): DatabaseConfig => readDatabaseConfig() },
  mongo: { provide: MONGO_CONFIG, useFactory: (): MongoConfig => readMongoConfig() },
  youtube: { provide: YOUTUBE_CONFIG, useFactory: (): YouTubeConfig => readYouTubeConfig() },
  adminAuth: {
    provide: ADMIN_AUTH_CONFIG,
    useFactory: (): AdminAuthConfig => readAdminAuthConfig(),
  },
  automationAuth: {
    provide: AUTOMATION_AUTH_CONFIG,
    useFactory: (): AutomationAuthConfig => readAutomationAuthConfig(),
  },
  redis: { provide: REDIS_CONFIG, useFactory: (): RedisConfig => readRedisConfig() },
  relay: { provide: RELAY_CONFIG, useFactory: (): RelayConfig => readRelayConfig() },
  lease: { provide: LEASE_CONFIG, useFactory: (): LeaseConfig => readLeaseConfig() },
  reconcile: {
    provide: RECONCILE_CONFIG,
    useFactory: (): ReconcileConfig => readReconcileConfig(),
  },
  embedder: { provide: EMBEDDER_CONFIG, useFactory: (): EmbedderConfig => readEmbedderConfig() },
  queryConcurrency: {
    provide: QUERY_CONCURRENCY_CONFIG,
    useFactory: (): QueryConcurrencyConfig => readQueryConcurrencyConfig(),
  },
} satisfies Record<string, FactoryProvider>

export type ApiConfigFeature = keyof typeof PROVIDERS

/**
 * 설정 provider 모듈. 쓰는 모듈이 필요한 설정만 등록한다(예: DatabaseModule은 'database'만).
 * 그래서 db:migrate 컨텍스트는 HTTP·Mongo·YouTube 설정을 만들지 않고, 각 설정은 그 컨텍스트가 만들어질 때 한 번 읽힌다.
 */
@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: Nest 동적 모듈은 static forFeature를 가진 @Module 클래스여야 한다
export class ApiConfigModule {
  static forFeature(...features: ApiConfigFeature[]): DynamicModule {
    const providers = features.map((feature) => PROVIDERS[feature])
    return {
      module: ApiConfigModule,
      providers,
      exports: providers.map((provider) => provider.provide),
    }
  }
}
