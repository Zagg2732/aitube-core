import { Test } from '@nestjs/testing'
import { describe, expect, it } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { HealthService } from '../../src/modules/health/health.service.js'

/** 실제 AppModule 배선(바꿀 의존성 없음) */
const compileApp = () => Test.createTestingModule({ imports: [AppModule] }).compile()

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('헬스 체크 API', () => {
  it('AppModule이 HealthService를 주입하고 일관된 부팅 메타데이터를 반환한다', async () => {
    const moduleRef = await compileApp()
    try {
      const healthService = moduleRef.get(HealthService)
      const first = healthService.getHealth()

      expect(Object.keys(first).sort()).toEqual(['bootId', 'startedAt', 'status'])
      expect(first.status).toBe('ok')
      expect(first.bootId).toMatch(UUID_V4)
      expect(new Date(first.startedAt).toISOString()).toBe(first.startedAt)
      expect(healthService.getHealth()).toEqual(first)
    } finally {
      await moduleRef.close()
    }
  })

  it('GET /health가 HTTP 200 JSON으로 일관된 부팅 메타데이터를 반환한다', async () => {
    const app = (await compileApp()).createNestApplication({ logger: false })
    try {
      await app.listen(0, '127.0.0.1')
      const url = new URL('/health', await app.getUrl())

      const response = await fetch(url)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)

      const body = (await response.json()) as Record<string, unknown>
      expect(Object.keys(body).sort()).toEqual(['bootId', 'startedAt', 'status'])
      expect(body.status).toBe('ok')
      expect(body.bootId).toMatch(UUID_V4)
      expect(new Date(String(body.startedAt)).toISOString()).toBe(body.startedAt)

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
      expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)
      expect(await response.json()).toEqual({ service: 'aitube-api', status: 'ok' })
    } finally {
      await app.close()
    }
  })
})
