import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { DiscoveryService } from '../../src/modules/discovery/discovery.service.js'
import { DiscoveryRepository } from '../../src/modules/discovery/repository/discovery.repository.js'
import { HealthService } from '../../src/modules/health/health.service.js'

/** JSON 응답의 content-type(charset 등 매개변수 허용) */
const JSON_CONTENT_TYPE_PATTERN = /^application\/json\b/

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('헬스 체크 API', () => {
  it('GET /health가 HTTP 200 JSON으로 주입된 HealthService와 같은 일관된 부팅 메타데이터를 반환한다', async () => {
    const app = (await compileApp()).createNestApplication({ logger: false })
    try {
      await app.listen(0, '127.0.0.1')
      const url = new URL('/health', await app.getUrl())

      const response = await fetch(url)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toMatch(JSON_CONTENT_TYPE_PATTERN)

      const body = (await response.json()) as Record<string, unknown>
      expect(Object.keys(body).sort()).toEqual(['bootId', 'startedAt', 'status'])
      expect(body.status).toBe('ok')
      expect(body.bootId).toMatch(UUID_V4)
      expect(new Date(String(body.startedAt)).toISOString()).toBe(body.startedAt)
      expect(app.get(HealthService).getHealth()).toEqual(body)

      const repeated = await fetch(url)
      expect(repeated.status).toBe(200)
      expect(await repeated.json()).toEqual(body)
    } finally {
      await app.close()
    }
  })

  it('GET /가 HTTP 200 JSON으로 서비스 이름과 상태를 반환한다', async () => {
    const app = (await compileApp()).createNestApplication({ logger: false })
    try {
      await app.listen(0, '127.0.0.1')
      const response = await fetch(new URL('/', await app.getUrl()))

      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toMatch(JSON_CONTENT_TYPE_PATTERN)
      expect(await response.json()).toEqual({ service: 'aitube-api', status: 'ok' })
    } finally {
      await app.close()
    }
  })

  it('Postgres·Mongo에 닿지 않고 YOUTUBE_API_KEY가 없어도 HTTP 서버가 뜨고, discovery 리포지토리·서비스가 실제 클래스로 만들어진다', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://synth:synth@127.0.0.1:1/aitube')
    vi.stubEnv('MONGODB_URI', 'mongodb://synth:synth@127.0.0.1:1/aitube?authSource=admin')
    vi.stubEnv('YOUTUBE_API_KEY', '')
    const app = (await compileApp()).createNestApplication({ logger: false })
    try {
      await app.listen(0, '127.0.0.1')
      const response = await fetch(new URL('/health', await app.getUrl()))

      expect(response.status).toBe(200)
      expect(app.get(DiscoveryRepository)).toBeInstanceOf(DiscoveryRepository)
      expect(app.get(DiscoveryService)).toBeInstanceOf(DiscoveryService)
    } finally {
      await app.close()
    }
  })
})

/** 실제 AppModule 배선(바꿀 의존성 없음) */
function compileApp() {
  return Test.createTestingModule({ imports: [AppModule] }).compile()
}
