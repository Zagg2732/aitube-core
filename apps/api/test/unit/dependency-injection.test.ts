// 클래스 의존성은 @Inject 없이 생성자 타입 메타데이터(design:paramtypes)로 주입된다(구조 정본 §8).
// 테스트 변환기(Vitest 기본 Oxc)가 메타데이터를 내지 않거나, 주입 클래스를 import type으로 가져와 메타데이터가 Object가 되면 실패한다.
// 실제 AppModule을 그대로 조립한다(DB·Mongo는 부팅 때 연결하지 않으므로 접속 없음).
import 'reflect-metadata'
import { Test, type TestingModule } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AppModule, JobsAppModule } from '../../src/app.module.js'
import { DatabaseModule } from '../../src/common/database/database.module.js'
import { AdminAuthController } from '../../src/modules/admin-auth/admin-auth.controller.js'
import { AdminAuthService } from '../../src/modules/admin-auth/admin-auth.service.js'
import { DiscoveryController } from '../../src/modules/discovery/discovery.controller.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import { DiscoveryRepository } from '../../src/modules/discovery/repository/discovery.repository.js'
import { YouTubeRawLogRepository } from '../../src/modules/discovery/repository/youtube-raw-log.repository.js'
import { HealthController } from '../../src/modules/health/health.controller.js'
import { HealthService } from '../../src/modules/health/health.service.js'
import { WorkerAuthGuard } from '../../src/modules/pipeline/guard/worker-auth.guard.js'
import {
  PipelineController,
  PipelineInternalController,
} from '../../src/modules/pipeline/pipeline.controller.js'
import { PipelineSettingsModule } from '../../src/modules/pipeline/pipeline.module.js'
import {
  PipelineCompletionService,
  PipelineLeaseService,
  PipelineRelayService,
  PipelineService,
  PipelineSettingsService,
  PipelineWorkerService,
} from '../../src/modules/pipeline/pipeline.service.js'
import { JobCompletionRepository } from '../../src/modules/pipeline/repository/job-completion.repository.js'
import { PipelineRepository } from '../../src/modules/pipeline/repository/pipeline.repository.js'
import { PipelineSettingsRepository } from '../../src/modules/pipeline/repository/pipeline-settings.repository.js'
import { StatusController } from '../../src/modules/status/status.controller.js'
import { StatusService } from '../../src/modules/status/status.service.js'

type Class = abstract new (...args: never[]) => unknown

/** [주입받는 클래스, 생성자 매개변수 위치, 주입되는 클래스] — @Inject 없이 타입으로만 받는 곳 전부 */
const CLASS_INJECTIONS: ReadonlyArray<readonly [Class, number, Class]> = [
  [StatusController, 0, StatusService],
  [HealthController, 0, HealthService],
  [AdminAuthController, 0, AdminAuthService],
  [PipelineController, 0, PipelineService],
  [PipelineService, 0, PipelineRepository],
  [PipelineInternalController, 0, PipelineLeaseService],
  [PipelineInternalController, 1, PipelineCompletionService],
  [PipelineCompletionService, 0, JobCompletionRepository],
  [PipelineLeaseService, 0, PipelineRepository],
  [PipelineWorkerService, 0, PipelineRepository],
  [WorkerAuthGuard, 0, PipelineWorkerService],
  [DiscoveryController, 0, DiscoveryService],
  [DiscoveryService, 0, DiscoveryRepository],
  [DiscoveryService, 1, YouTubeRawLogRepository],
]

/** ROLE=jobs(JobsAppModule)에서만 등록되는 클래스 주입 */
const JOBS_CLASS_INJECTIONS: ReadonlyArray<readonly [Class, number, Class]> = [
  [PipelineRelayService, 0, PipelineRepository],
]

/** CLI(settings:summary-model)의 PipelineSettingsModule에서만 등록되는 클래스 주입 */
const SETTINGS_CLASS_INJECTIONS: ReadonlyArray<readonly [Class, number, Class]> = [
  [PipelineSettingsService, 0, PipelineSettingsRepository],
]

const label = ([consumer, index, dependency]: readonly [Class, number, Class]) =>
  `${consumer.name}[${index}] ← ${dependency.name}`

describe('생성자 타입 메타데이터(design:paramtypes)', () => {
  it.each(
    [...CLASS_INJECTIONS, ...JOBS_CLASS_INJECTIONS, ...SETTINGS_CLASS_INJECTIONS].map(
      (entry) => [label(entry), entry] as const,
    ),
  )(
    '변환기가 생성자 타입 메타데이터를 실제 클래스로 남긴다: %s',
    (_name, [consumer, index, dependency]) => {
      const paramTypes: unknown[] = Reflect.getMetadata('design:paramtypes', consumer) ?? []
      expect(paramTypes[index]).toBe(dependency)
    },
  )
})

describe('실제 AppModule 클래스 주입(@Inject 없음)', () => {
  let moduleRef: TestingModule

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  })

  afterAll(async () => {
    await moduleRef?.close()
  })

  it.each(CLASS_INJECTIONS.map((entry) => [label(entry), entry] as const))(
    '실제 AppModule에서 같은 provider 인스턴스가 주입된다: %s',
    (_name, [consumer, , dependency]) => {
      const instance = moduleRef.get(consumer, { strict: false })
      expect(Object.values(instance as object)).toContain(
        moduleRef.get(dependency, { strict: false }),
      )
    },
  )
})

describe('실제 JobsAppModule 클래스 주입(@Inject 없음)', () => {
  let moduleRef: TestingModule

  beforeAll(async () => {
    // 컴파일만 한다(onApplicationBootstrap 미호출 → relay 미시작, Redis 미연결)
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:1')
    moduleRef = await Test.createTestingModule({ imports: [JobsAppModule] }).compile()
  })

  afterAll(async () => {
    await moduleRef?.close()
    vi.unstubAllEnvs()
  })

  it.each(JOBS_CLASS_INJECTIONS.map((entry) => [label(entry), entry] as const))(
    '실제 JobsAppModule에서 같은 provider 인스턴스가 주입된다: %s',
    (_name, [consumer, , dependency]) => {
      const instance = moduleRef.get(consumer, { strict: false })
      expect(Object.values(instance as object)).toContain(
        moduleRef.get(dependency, { strict: false }),
      )
    },
  )
})

describe('실제 PipelineSettingsModule 클래스 주입(@Inject 없음, CLI settings:summary-model)', () => {
  let moduleRef: TestingModule

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, PipelineSettingsModule],
    }).compile()
  })

  afterAll(async () => {
    await moduleRef?.close()
  })

  it.each(SETTINGS_CLASS_INJECTIONS.map((entry) => [label(entry), entry] as const))(
    '실제 PipelineSettingsModule에서 같은 provider 인스턴스가 주입된다: %s',
    (_name, [consumer, , dependency]) => {
      const instance = moduleRef.get(consumer, { strict: false })
      expect(Object.values(instance as object)).toContain(
        moduleRef.get(dependency, { strict: false }),
      )
    },
  )
})
