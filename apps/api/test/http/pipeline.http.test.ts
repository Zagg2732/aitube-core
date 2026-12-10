// 실제 AppModule 배선에서 PipelineRepository만 가짜로 바꿔(overrideProvider) POST /admin/pipeline/jobs의 인증·검증·상태 코드를 확인한다.
// 합성 관리자 자격증명으로 실제 로그인해 받은 세션 토큰을 보낸다. 실제 PG 동시성·트랜잭션은 test/db.
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import {
  type NewJob,
  PipelineRepository,
} from '../../src/modules/pipeline/repository/pipeline.repository.js'

const insertQueuedJob = vi.fn<(job: NewJob) => Promise<boolean>>()

let app: INestApplication
let jobsUrl: URL
let sessionToken: string

const valid = { videoId: 'Synth_vid-1', whisperModel: 'large-v3' }

beforeAll(async () => {
  vi.stubEnv('ADMIN_USERNAME', 'synthetic-admin')
  vi.stubEnv('ADMIN_PASSWORD', 'synthetic-password-0001')
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PipelineRepository)
    .useValue({ insertQueuedJob })
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  jobsUrl = new URL('/admin/pipeline/jobs', await app.getUrl())
  vi.unstubAllEnvs()
  const login = await fetch(new URL('/admin/auth/login', jobsUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'synthetic-admin', password: 'synthetic-password-0001' }),
  })
  sessionToken = ((await login.json()) as { token: string }).token
})

beforeEach(() => {
  insertQueuedJob.mockReset()
})

afterAll(async () => {
  await app.close()
})

describe('POST /admin/pipeline/jobs', () => {
  it('관리자 세션이 없거나 틀리면 401이고 저장소를 부르지 않는다', async () => {
    for (const token of [null, 'not-a-real-session-token-0000']) {
      const response = await submit(valid, token)
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer')
    }
    expect(insertQueuedJob).not.toHaveBeenCalled()
  })

  it('새 잡이면 201, 같은 영상·모델 재제출이면 200과 같은 jobKey를 돌려준다(no-store)', async () => {
    insertQueuedJob.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const first = await submit(valid)
    expect(first.status).toBe(201)
    expect(await first.json()).toEqual({ jobKey: 'transcribe-Synth_vid-1-large-v3', created: true })

    const again = await submit(valid)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({
      jobKey: 'transcribe-Synth_vid-1-large-v3',
      created: false,
    })
    expect(again.headers.get('cache-control')).toBe('no-store')
  })

  it('잘못된 videoId·whisperModel·알 수 없는 필드·빠진 필드는 400이고 저장소를 부르지 않는다', async () => {
    // DTO가 제출 본문의 유일한 검증이다: 데코레이터(형식·길이·타입)와 전역 파이프(알 수 없는·빠진 필드)마다 1행
    const invalid = [
      { ...valid, videoId: 'short' },
      { ...valid, videoId: 12345678901 },
      { ...valid, whisperModel: 'large:v3' },
      { ...valid, whisperModel: 'a'.repeat(65) },
      { ...valid, kind: 'summarize' },
      { videoId: valid.videoId },
    ]
    for (const body of invalid) {
      const response = await submit(body)
      expect(response.status, JSON.stringify(body)).toBe(400)
    }
    expect(insertQueuedJob).not.toHaveBeenCalled()
  })
})

function submit(body: unknown, token: string | null = sessionToken) {
  return fetch(jobsUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })
}
