import { type FactoryProvider, Module } from '@nestjs/common'
import {
  loadWorkerEnvFile,
  readWorkerConfig,
  readWorkerVersion,
  type WorkerConfig,
} from './worker-config.js'

/** 타입 지정 설정 DI 토큰: `@Inject(WORKER_CONFIG) config: WorkerConfig` */
export const WORKER_CONFIG = Symbol('WORKER_CONFIG')
/** 워커 버전 문자열(package.json version) */
export const WORKER_VERSION = Symbol('WORKER_VERSION')

const PROVIDERS = [
  {
    provide: WORKER_CONFIG,
    // env 파일(권한 검사 후)을 먼저 읽고 프로세스 환경 전체로 설정을 검증한다
    useFactory: (): WorkerConfig => {
      loadWorkerEnvFile()
      return readWorkerConfig()
    },
  },
  { provide: WORKER_VERSION, useFactory: (): string => readWorkerVersion() },
] satisfies FactoryProvider[]

/**
 * 워커 설정 provider 모듈. 워커는 역할이 하나라 설정 전체를 기동 때 한 번 읽고 검증한다(fail-closed).
 */
@Module({
  providers: PROVIDERS,
  exports: PROVIDERS.map((provider) => provider.provide),
})
export class WorkerConfigModule {}
