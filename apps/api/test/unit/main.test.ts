// 서버 진입점(src/main.ts)의 ROLE 분기. 실제 AppModule·JobsAppModule로 띄운다.
// DB·Redis는 닿지 않는 주소(127.0.0.1:1)만 쓰고, HTTP는 임의 포트(PORT 0)·루프백에만 연다.
import type { INestApplication, INestApplicationContext } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiConfigError } from '../../src/common/config/api-config.js'
import { HTTP_CONFIG } from '../../src/common/config/api-config.module.js'
import { bootstrap } from '../../src/main.js'
import { PipelineRelayService } from '../../src/modules/pipeline/pipeline.service.js'

const UNREACHABLE_DATABASE_URL = 'postgres://synth:synth@127.0.0.1:1/aitube'
let app: INestApplicationContext | undefined

function stubEnv(env: Record<string, string>): void {
  vi.stubEnv('DATABASE_URL', UNREACHABLE_DATABASE_URL)
  vi.stubEnv('MONGODB_URI', 'mongodb://synth:synth@127.0.0.1:1/aitube')
  vi.stubEnv('HOST', '127.0.0.1')
  vi.stubEnv('PORT', '0')
  vi.stubEnv('REDIS_URL', '')
  vi.stubEnv('RELAY_INTERVAL_MS', '60000')
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
}

/** relay 루프 시작 지점. 어느 경로로 등록·기동되든 부팅 훅이 불리면 잡힌다 */
const relayBoot = vi.spyOn(PipelineRelayService.prototype, 'onApplicationBootstrap')

afterEach(async () => {
  await app?.close()
  app = undefined
  vi.unstubAllEnvs()
  relayBoot.mockClear()
})

describe('ROLE별 기동(main.ts bootstrap)', () => {
  it('ROLE이 없으면 api: HTTP 서버를 루프백 임의 포트로 열고 relay는 없으며 Redis 설정을 요구하지 않는다', async () => {
    stubEnv({ ROLE: '' })
    app = await bootstrap({ logger: false })
    const server = (app as INestApplication).getHttpServer()
    expect(server.listening).toBe(true)
    expect(server.address()).toMatchObject({ address: '127.0.0.1' })
    expect(() => app?.get(PipelineRelayService, { strict: false })).toThrow()
    expect(relayBoot).not.toHaveBeenCalled()
  })

  it('ROLE=api도 같은 HTTP 앱이고 relay를 기동하지 않는다', async () => {
    stubEnv({ ROLE: 'api', REDIS_URL: 'redis://127.0.0.1:1' })
    app = await bootstrap({ logger: false })
    expect((app as INestApplication).getHttpServer().listening).toBe(true)
    expect(() => app?.get(PipelineRelayService, { strict: false })).toThrow()
    expect(relayBoot).not.toHaveBeenCalled()
  })

  it('ROLE=jobs: HTTP 서버 없이 컨텍스트만 띄우고 relay 루프가 돈다', async () => {
    stubEnv({ ROLE: 'jobs', REDIS_URL: 'redis://127.0.0.1:1' })
    app = await bootstrap({ logger: false })
    expect('getHttpServer' in app).toBe(false)
    expect(() => app?.get(HTTP_CONFIG, { strict: false })).toThrow()
    expect(app.get(PipelineRelayService).running).toBe(true)
    expect(relayBoot).toHaveBeenCalledOnce()
  })

  it('ROLE=jobs인데 REDIS_URL이 없으면 기동이 실패한다(fail-closed)', async () => {
    stubEnv({ ROLE: 'jobs' })
    await expect(bootstrap({ logger: false })).rejects.toThrow(
      new ApiConfigError('REDIS_URL이 없습니다(jobs 역할은 Redis 설정이 필수).'),
    )
  })

  it.each(['worker', 'JOBS', ' api'])(
    '알 수 없는 ROLE(%j)은 모듈을 만들기 전에 값 없이 실패한다',
    async (role) => {
      stubEnv({ ROLE: role })
      await expect(bootstrap({ logger: false })).rejects.toThrow(
        new ApiConfigError('ROLE은 api·jobs 중 하나여야 합니다.'),
      )
    },
  )

  it('ROLE=api 부팅은 complete 경로에만 16MB 본문 한도를 걸고 다른 경로는 기본 한도(100kb)를 유지한다', async () => {
    stubEnv({ ROLE: 'api' })
    app = await bootstrap({ logger: false })
    const baseUrl = await (app as INestApplication).getUrl()
    const post = (path: string, body: string) =>
      fetch(new URL(path, baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${'A'.repeat(43)}` },
        body,
      })
    const large = JSON.stringify({ generation: 1, pad: 'a'.repeat(1024 * 1024) })
    expect((await post('/internal/jobs/transcribe-Synth_vid-1-large-v3/claim', large)).status).toBe(
      413,
    )
    // 본문은 읽히고(413 아님) 가드가 닿지 않는 DB로 워커를 확인하다 실패한다
    expect(
      (await post('/internal/jobs/transcribe-Synth_vid-1-large-v3/complete', large)).status,
    ).not.toBe(413)
  })
})
