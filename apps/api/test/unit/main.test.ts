// 서버 진입점(src/main.ts)의 ROLE 분기. 실제 AppModule·JobsAppModule로 띄운다.
// DB·Redis는 닿지 않는 주소(127.0.0.1:1)만 쓰고, HTTP는 임의 포트(PORT 0)·루프백에만 연다.
import type { INestApplication, INestApplicationContext } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiConfigError } from '../../src/common/config/api-config.js'
import { HTTP_CONFIG } from '../../src/common/config/api-config.module.js'
import { bootstrap } from '../../src/main.js'
import { CatalogStatsSchedulerService } from '../../src/modules/catalog/catalog.service.js'
import {
  PipelineCollectionSchedulerService,
  PipelinePeriodicCollectionService,
  PipelineReconcilerService,
  PipelineRelayService,
} from '../../src/modules/pipeline/pipeline.service.js'
import { SearchIndexSchedulerService } from '../../src/modules/search/search.service.js'

const UNREACHABLE_DATABASE_URL = 'postgres://synth:synth@127.0.0.1:1/aitube'
let app: INestApplicationContext | undefined

/** relay 루프 시작 지점. 어느 경로로 등록·기동되든 부팅 훅이 불리면 잡힌다 */
const statsBoot = vi.spyOn(CatalogStatsSchedulerService.prototype, 'onApplicationBootstrap')
const relayBoot = vi.spyOn(PipelineRelayService.prototype, 'onApplicationBootstrap')
const periodicBoot = vi.spyOn(PipelinePeriodicCollectionService.prototype, 'onApplicationBootstrap')
const searchBoot = vi.spyOn(SearchIndexSchedulerService.prototype, 'onApplicationBootstrap')

afterEach(async () => {
  await app?.close()
  app = undefined
  vi.unstubAllEnvs()
  relayBoot.mockClear()
  statsBoot.mockClear()
  searchBoot.mockClear()
  periodicBoot.mockClear()
})

describe('ROLE별 기동(main.ts bootstrap)', () => {
  // ROLE 기본값(빈 값 → api)은 readRole 단위 시험이 본다
  it('ROLE=api: HTTP 서버를 루프백 임의 포트로 열고 relay·reconciler는 없으며 Redis 설정을 요구하지 않는다', async () => {
    stubEnv({ ROLE: 'api' })
    app = await bootstrap({ logger: false })
    const server = (app as INestApplication).getHttpServer()
    expect(server.listening).toBe(true)
    expect(server.address()).toMatchObject({ address: '127.0.0.1' })
    expect(() => app?.get(PipelineRelayService, { strict: false })).toThrow()
    expect(() => app?.get(PipelineReconcilerService, { strict: false })).toThrow()
    expect(() => app?.get(PipelineCollectionSchedulerService, { strict: false })).toThrow()
    expect(() => app?.get(CatalogStatsSchedulerService, { strict: false })).toThrow()
    expect(() => app?.get(PipelinePeriodicCollectionService, { strict: false })).toThrow()
    expect(() => app?.get(SearchIndexSchedulerService, { strict: false })).toThrow()
    expect(relayBoot).not.toHaveBeenCalled()
  })

  it('ROLE=jobs: HTTP 서버 없이 컨텍스트만 띄우고 relay·reconciler·수집 실행기 루프가 돈다', async () => {
    stubEnv({ ROLE: 'jobs', REDIS_URL: 'redis://127.0.0.1:1', EMBEDDER_URL: 'http://127.0.0.1:1' })
    app = await bootstrap({ logger: false })
    expect('getHttpServer' in app).toBe(false)
    expect(() => app?.get(HTTP_CONFIG, { strict: false })).toThrow()
    expect(app.get(PipelineRelayService).running).toBe(true)
    expect(app.get(PipelineReconcilerService).running).toBe(true)
    expect(app.get(PipelineCollectionSchedulerService).running).toBe(true)
    expect(relayBoot).toHaveBeenCalledOnce()
    expect(statsBoot).toHaveBeenCalledOnce()
    expect(periodicBoot).toHaveBeenCalledOnce()
    expect(searchBoot).toHaveBeenCalledOnce()
  })

  it('ROLE=jobs인데 REDIS_URL이 없으면 기동이 실패한다(fail-closed)', async () => {
    stubEnv({ ROLE: 'jobs' })
    await expect(bootstrap({ logger: false })).rejects.toThrow(
      new ApiConfigError('REDIS_URL이 없습니다(jobs 역할은 Redis 설정이 필수).'),
    )
  })

  it('알 수 없는 ROLE은 모듈을 만들기 전에 값 없이 실패한다', async () => {
    stubEnv({ ROLE: 'worker' })
    await expect(bootstrap({ logger: false })).rejects.toThrow(
      new ApiConfigError('ROLE은 api·jobs 중 하나여야 합니다.'),
    )
  })

  it('ROLE=api 부팅은 complete 경로에만 16MB 본문 한도를 걸고 다른 경로는 기본 한도(100kb)를 유지한다', async () => {
    stubEnv({ ROLE: 'api' })
    app = await bootstrap({ logger: false })
    const baseUrl = await (app as INestApplication).getUrl()
    const large = JSON.stringify({ generation: 1, pad: 'a'.repeat(1024 * 1024) })
    const claim = await post(baseUrl, '/internal/jobs/transcribe-Synth_vid-1-large-v3/claim', large)
    expect(claim.status).toBe(413)
    // 본문은 읽히고(413 아님) 가드가 닿지 않는 DB로 워커를 확인하다 실패한다
    const complete = await post(
      baseUrl,
      '/internal/jobs/transcribe-Synth_vid-1-large-v3/complete',
      large,
    )
    expect(complete.status).not.toBe(413)
  })
})

function stubEnv(env: Record<string, string>): void {
  vi.stubEnv('DATABASE_URL', UNREACHABLE_DATABASE_URL)
  vi.stubEnv('MONGODB_URI', 'mongodb://synth:synth@127.0.0.1:1/aitube')
  vi.stubEnv('HOST', '127.0.0.1')
  vi.stubEnv('PORT', '0')
  vi.stubEnv('REDIS_URL', '')
  vi.stubEnv('YOUTUBE_API_KEY', '')
  vi.stubEnv('RELAY_INTERVAL_MS', '60000')
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
}

function post(baseUrl: string, path: string, body: string): Promise<Response> {
  return fetch(new URL(path, baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${'A'.repeat(43)}` },
    body,
  })
}
