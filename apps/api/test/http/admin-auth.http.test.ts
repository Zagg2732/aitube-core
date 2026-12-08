// 관리자 인증 HTTP 통합 테스트. 실제 AppModule 배선에 DB·Mongo 접근만 가짜로 바꿔(overrideProvider) 띄우고,
// 합성 자격증명으로 로그인·로그아웃·만료·실패 제한과 관리자 API 3개의 보호를 확인한다.
import type { INestApplication, ModuleMetadata } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ObjectId } from 'mongodb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../../src/app.module.js'
import { DatabaseModule } from '../../src/common/database/database.module.js'
import { MONGO_CLIENT, MONGO_URI, MongoModule } from '../../src/common/mongo/mongo.module.js'
import {
  AdminAuthService,
  LOGIN_FAILURE_LIMIT,
} from '../../src/modules/admin-auth/admin-auth.service.js'
import {
  ADMIN_SESSION_VERIFIER,
  AdminAuthGuard,
} from '../../src/modules/admin-auth/guard/admin-auth.guard.js'
import { DiscoveryModule } from '../../src/modules/discovery/discovery.module.js'
import { DiscoveryRepository } from '../../src/modules/discovery/repository/discovery.repository.js'

const USERNAME = 'synthetic-admin'
const PASSWORD = 'synthetic-password-0001'
const T0 = new Date('2026-12-08T00:00:00.000Z')
const objectId = new ObjectId('abcdef0123456789abcdef01')
const rawDocument = {
  _id: objectId,
  entityIds: ['synthetic01'],
  resource: 'channels',
  status: 200,
  ok: true,
  fetchedAt: T0,
  durationMs: 1,
  body: { items: ['합성 원본'] },
  params: {},
}

const loadPreview = vi.fn()
const cursor = { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() }
const collection = { find: vi.fn(), findOne: vi.fn() }
const mongoClient = {
  connect: vi.fn(),
  db: () => ({ collection: () => collection }),
  close: vi.fn(),
}

/** 데이터 접근 흔적(리포지토리·Mongo 연결·조회) */
const dataCalls = () =>
  loadPreview.mock.calls.length +
  mongoClient.connect.mock.calls.length +
  collection.find.mock.calls.length +
  collection.findOne.mock.calls.length

let app: INestApplication | undefined
let base: URL

async function startApp(
  env: Record<string, string> = {},
  imports: NonNullable<ModuleMetadata['imports']> = [AppModule],
) {
  loadPreview.mockReset().mockResolvedValue({
    summary: { total: 0, pass: 0, review: 0, reject: 0 },
    channels: [],
  })
  mongoClient.connect.mockReset().mockResolvedValue(undefined)
  collection.find.mockReset().mockReturnValue(cursor)
  collection.findOne.mockReset().mockResolvedValue(rawDocument)
  cursor.sort.mockReset().mockReturnValue(cursor)
  cursor.limit.mockReset().mockReturnValue(cursor)
  cursor.toArray.mockReset().mockResolvedValue([rawDocument])
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  const moduleRef = await Test.createTestingModule({ imports })
    .overrideProvider(DiscoveryRepository)
    .useValue({ loadPreview })
    .overrideProvider(MONGO_CLIENT)
    .useValue(mongoClient)
    .overrideProvider(MONGO_URI)
    .useValue('mongodb://synthetic-user:synthetic-password@127.0.0.1:1')
    .compile()
  app = moduleRef.createNestApplication({ logger: false })
  await app.listen(0, '127.0.0.1')
  base = new URL(await app.getUrl())
}

const configured = (extra: Record<string, string> = {}) =>
  startApp({ ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: PASSWORD, ...extra })

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  await app?.close()
  app = undefined
})

const login = (body: unknown = { username: USERNAME, password: PASSWORD }, headers = {}) =>
  fetch(new URL('/admin/auth/login', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

async function loginToken(): Promise<string> {
  const response = await login()
  expect(response.status).toBe(200)
  return ((await response.json()) as { token: string }).token
}

/** 보호 대상 관리자 API 3개(목록·상세는 유효한 매개변수) */
const ADMIN_APIS = [
  '/admin/discovery/preview',
  '/admin/discovery/raw?entityId=synthetic01',
  `/admin/discovery/raw/${objectId}`,
]

const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(new URL(path, base), { headers })
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

async function expectUnauthorized(response: Response) {
  expect(response.status).toBe(401)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('www-authenticate')).toBe('Bearer')
  expect(await response.json()).toEqual({
    statusCode: 401,
    error: 'Unauthorized',
    message: '관리자 로그인이 필요합니다.',
  })
}

describe('관리자 API 보호', () => {
  it('GET /와 /health는 세션 없이 열린다', async () => {
    await configured()
    expect((await get('/')).status).toBe(200)
    expect((await get('/health')).status).toBe(200)
  })

  it.each([
    ['세션 누락', {}],
    ['위조 토큰', bearer('A'.repeat(43))],
    ['형식이 다른 인증 헤더', { authorization: `Basic ${btoa(`${USERNAME}:${PASSWORD}`)}` }],
    [
      '클라이언트가 보낸 역할·신원 헤더',
      { 'x-admin': 'true', 'x-role': 'admin', 'x-user': USERNAME },
    ],
  ])('%s는 관리자 API 3개 모두 401이고 데이터 조회가 일어나지 않는다', async (_name, headers) => {
    await configured()
    for (const path of ADMIN_APIS) await expectUnauthorized(await get(path, headers))
    expect(dataCalls()).toBe(0)
  })

  it('세션이 없으면 잘못된 매개변수도 검증(400) 전에 401로 끝난다', async () => {
    await configured()
    await expectUnauthorized(await get('/admin/discovery/raw?entityId=잘못된값'))
    await expectUnauthorized(await get('/admin/discovery/raw/not-an-id'))
    expect(dataCalls()).toBe(0)
  })

  it('유효한 세션이면 관리자 API 3개가 기존 응답을 no-store로 돌려준다', async () => {
    await configured()
    const token = await loginToken()

    const [preview, list, detail] = await Promise.all(
      ADMIN_APIS.map((path) => get(path, bearer(token))),
    )
    expect([preview.status, list.status, detail.status]).toEqual([200, 200, 200])
    for (const response of [preview, list, detail]) {
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(await preview.json()).toEqual({
      summary: { total: 0, pass: 0, review: 0, reject: 0 },
      channels: [],
    })
    expect(await list.json()).toMatchObject({
      entityId: 'synthetic01',
      items: [{ id: `${objectId}` }],
    })
    expect(await detail.json()).toMatchObject({ id: `${objectId}`, body: rawDocument.body })
  })

  it('관리자 로그인이 설정되지 않으면 로그인은 503이고 관리자 API는 모두 401이다(fail closed)', async () => {
    await startApp({ ADMIN_USERNAME: '', ADMIN_PASSWORD: '' })

    const response = await login()
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(((await response.json()) as { message: string }).message).toBe(
      '관리자 로그인이 설정되지 않았습니다.',
    )
    for (const path of ADMIN_APIS) await expectUnauthorized(await get(path, bearer('A'.repeat(43))))
    expect((await get('/health')).status).toBe(200)
    expect(dataCalls()).toBe(0)
  })
})

describe('관리자 로그인·세션', () => {
  it('올바른 자격증명이면 만료 시각이 있는 무작위 세션을 발급하고 세션 확인이 통과한다', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T0 })
    await configured()

    const response = await login()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = (await response.json()) as { token: string; expiresAt: string }
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'token'])
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(body.expiresAt).toBe('2026-12-08T08:00:00.000Z')
    expect(await loginToken()).not.toBe(body.token)

    const session = await get('/admin/auth/session', bearer(body.token))
    expect(session.status).toBe(200)
    expect(await session.json()).toEqual({ expiresAt: body.expiresAt })
    await expectUnauthorized(await get('/admin/auth/session'))
  })

  it('틀린 아이디·비밀번호는 같은 401 안내만 주고 입력값을 응답에 싣지 않는다', async () => {
    await configured()
    for (const body of [
      { username: USERNAME, password: 'wrong-synthetic-password' },
      { username: 'wrong-synthetic-admin', password: PASSWORD },
    ]) {
      const response = await login(body)
      const text = await response.text()
      expect(response.status).toBe(401)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(JSON.parse(text)).toEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: '아이디 또는 비밀번호가 올바르지 않습니다.',
      })
      expect(text).not.toMatch(/synthetic-password|synthetic-admin|wrong/)
    }
  })

  it('만료된 세션은 관리자 API 3개 모두 401이다', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T0 })
    await configured({ ADMIN_SESSION_TTL_SECONDS: '60' })
    const token = await loginToken()

    vi.setSystemTime(new Date(T0.getTime() + 59_999))
    expect((await get(ADMIN_APIS[0], bearer(token))).status).toBe(200)
    vi.setSystemTime(new Date(T0.getTime() + 60_000))
    for (const path of ADMIN_APIS) await expectUnauthorized(await get(path, bearer(token)))
  })

  it('로그아웃하면 세션이 즉시 폐기되어 관리자 API 3개 모두 401이고, 다른 세션은 유지된다', async () => {
    await configured()
    const [token, other] = [await loginToken(), await loginToken()]

    const response = await fetch(new URL('/admin/auth/logout', base), {
      method: 'POST',
      headers: bearer(token),
    })
    expect(response.status).toBe(204)
    expect(response.headers.get('cache-control')).toBe('no-store')

    for (const path of ADMIN_APIS) await expectUnauthorized(await get(path, bearer(token)))
    expect((await get(ADMIN_APIS[0], bearer(other))).status).toBe(200)
  })

  it('로그인·로그아웃은 POST만 받고, 로그인은 브라우저 교차 출처(Origin)와 JSON 외 본문을 거부한다', async () => {
    await configured()
    expect((await get('/admin/auth/login')).status).toBe(404)
    expect((await get('/admin/auth/logout')).status).toBe(404)

    const crossOrigin = await login(undefined, { origin: 'https://attacker.invalid' })
    expect(crossOrigin.status).toBe(403)
    const form = await login(`username=${USERNAME}&password=${PASSWORD}`, {
      'content-type': 'application/x-www-form-urlencoded',
    })
    expect(form.status).toBe(415)
    expect((await login({ username: USERNAME })).status).toBe(400)
  })

  it(`자격증명 실패가 15분 안에 ${LOGIN_FAILURE_LIMIT}번 쌓이면 올바른 자격증명도 검증 없이 429, 창이 지나면 다시 로그인된다`, async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T0 })
    await configured()
    for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT; attempt += 1) {
      expect(
        (await login({ username: USERNAME, password: 'wrong-synthetic-password' })).status,
      ).toBe(401)
    }

    const limited = await login()
    expect(limited.status).toBe(429)
    expect(limited.headers.get('cache-control')).toBe('no-store')

    vi.setSystemTime(new Date(T0.getTime() + 15 * 60 * 1000))
    expect((await login()).status).toBe(200)
  })
})

/** 가드 인스턴스의 주입된 검증기(테스트에서만 private 생성자 인자를 읽는다) */
const verifierOf = (guard: AdminAuthGuard) => (guard as unknown as { verifier: unknown }).verifier

describe('관리자 가드 생성·검증기 배선', () => {
  it('실제 HTTP 앱(AppModule)에서 가드가 생성되고 AdminAuthService를 세션 검증기로 받는다', async () => {
    await configured()
    const guard = app?.get(AdminAuthGuard, { strict: false })
    const service = app?.get(AdminAuthService)

    expect(guard).toBeInstanceOf(AdminAuthGuard)
    expect(service).toBeInstanceOf(AdminAuthService)
    expect(verifierOf(guard as AdminAuthGuard)).toBe(service)
    expect(app?.get(ADMIN_SESSION_VERIFIER)).toBe(service)
  })

  it('AdminAuthModule이 없는 HTTP 컨텍스트(검증기 없음)에서는 가드가 생성되지만 어떤 토큰도 거부하고 데이터를 조회하지 않는다', async () => {
    await startApp({ ADMIN_USERNAME: USERNAME, ADMIN_PASSWORD: PASSWORD }, [
      DatabaseModule,
      MongoModule,
      DiscoveryModule,
    ])
    const guard = app?.get(AdminAuthGuard, { strict: false })

    expect(guard).toBeInstanceOf(AdminAuthGuard)
    expect(verifierOf(guard as AdminAuthGuard)).toBeUndefined()
    expect((await login()).status).toBe(404)
    for (const path of ADMIN_APIS) await expectUnauthorized(await get(path, bearer('A'.repeat(43))))
    expect(dataCalls()).toBe(0)
  })
})
