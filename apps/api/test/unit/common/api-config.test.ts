// 공용 설정(src/common/config): 기본값·범위 검증·드라이버 URI 그대로 전달·키 trim, 그리고 필요한 설정만 등록하는 모듈.
import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiConfigError,
  DEFAULT_DATABASE_URL,
  DEFAULT_MONGODB_URI,
  readAdminAuthConfig,
  readDatabaseConfig,
  readHttpConfig,
  readMongoConfig,
  readYouTubeConfig,
} from '../../../src/common/config/api-config.js'
import {
  ApiConfigModule,
  DATABASE_CONFIG,
  HTTP_CONFIG,
  MONGO_CONFIG,
} from '../../../src/common/config/api-config.module.js'

describe('HTTP 설정(HOST·PORT)', () => {
  it('비어 있으면 127.0.0.1:3001, 값이 있으면 그대로 쓰고 PORT 0(임의 포트)과 65535를 허용한다', () => {
    expect(readHttpConfig({})).toEqual({ host: '127.0.0.1', port: 3001 })
    expect(readHttpConfig({ HOST: '', PORT: '' })).toEqual({ host: '127.0.0.1', port: 3001 })
    expect(readHttpConfig({ HOST: '0.0.0.0', PORT: '0' })).toEqual({ host: '0.0.0.0', port: 0 })
    expect(readHttpConfig({ PORT: '65535' }).port).toBe(65535)
  })

  it.each(['65536', '-1', 'abc', '30.5', ' 3001', '0x10'])(
    'PORT가 0~65535 정수가 아니면(%j) 원문 없이 설정 오류로 실패한다',
    (port) => {
      const error = (() => {
        try {
          readHttpConfig({ PORT: port })
        } catch (caught) {
          return caught
        }
      })()
      expect(error).toBeInstanceOf(ApiConfigError)
      expect((error as Error).message).toBe('PORT는 0~65535 사이의 정수여야 합니다.')
    },
  )
})

describe('DB·Mongo·YouTube 설정', () => {
  it('DB·Mongo URI는 비면 로컬 기본값, 있으면 드라이버가 받는 형식을 바꾸지 않고 그대로 넘긴다', () => {
    expect(readDatabaseConfig({})).toEqual({ url: DEFAULT_DATABASE_URL })
    expect(readMongoConfig({ MONGODB_URI: '' })).toEqual({ uri: DEFAULT_MONGODB_URI })
    const socketDsn = 'postgresql://synth@/aitube?host=/var/run/postgresql'
    const multiHost =
      'mongodb://synth:p%40ss@h1.invalid:27017,h2.invalid:27018/aitube?replicaSet=rs0'
    expect(readDatabaseConfig({ DATABASE_URL: socketDsn })).toEqual({ url: socketDsn })
    expect(readMongoConfig({ MONGODB_URI: multiHost })).toEqual({ uri: multiHost })
    expect(readMongoConfig({ MONGODB_URI: 'mongodb+srv://synth@c.invalid/' }).uri).toBe(
      'mongodb+srv://synth@c.invalid/',
    )
  })

  it('YouTube 키는 앞뒤 공백을 지우고, 없거나 공백뿐이면 null', () => {
    expect(readYouTubeConfig({ YOUTUBE_API_KEY: '  synthetic-key  ' })).toEqual({
      apiKey: 'synthetic-key',
    })
    expect(readYouTubeConfig({ YOUTUBE_API_KEY: '   ' })).toEqual({ apiKey: null })
    expect(readYouTubeConfig({})).toEqual({ apiKey: null })
  })
})

describe('설정 모듈(ApiConfigModule.forFeature)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('요청한 설정만 등록하고 컨텍스트를 만들 때 환경을 읽는다', async () => {
    vi.stubEnv('PORT', 'not-a-port')
    vi.stubEnv('DATABASE_URL', 'postgres://synth:synth@127.0.0.1:1/aitube')
    const database = await Test.createTestingModule({
      imports: [ApiConfigModule.forFeature('database')],
    }).compile()
    try {
      expect(database.get(DATABASE_CONFIG)).toEqual({
        url: 'postgres://synth:synth@127.0.0.1:1/aitube',
      })
      expect(() => database.get(HTTP_CONFIG)).toThrow()
      expect(() => database.get(MONGO_CONFIG)).toThrow()
    } finally {
      await database.close()
    }

    vi.stubEnv('PORT', '0')
    const http = await Test.createTestingModule({
      imports: [ApiConfigModule.forFeature('http')],
    }).compile()
    try {
      expect(http.get(HTTP_CONFIG)).toEqual({ host: '127.0.0.1', port: 0 })
    } finally {
      await http.close()
    }
  })
})

describe('관리자 인증 설정(ADMIN_USERNAME·ADMIN_PASSWORD·ADMIN_SESSION_TTL_SECONDS)', () => {
  const password = 'synthetic-password-0001'

  it('둘 다 비어 있으면 로그인을 끄고(credentials null), 수명 기본값은 8시간이다', () => {
    expect(readAdminAuthConfig({})).toEqual({ credentials: null, sessionTtlSeconds: 28_800 })
    expect(readAdminAuthConfig({ ADMIN_USERNAME: ' ', ADMIN_PASSWORD: '' })).toEqual({
      credentials: null,
      sessionTtlSeconds: 28_800,
    })
  })

  it('아이디는 앞뒤 공백을 자르고 비밀번호는 그대로 쓰며, 수명 60초~7일을 허용한다', () => {
    expect(
      readAdminAuthConfig({
        ADMIN_USERNAME: ' synthetic-admin ',
        ADMIN_PASSWORD: ` ${password} `,
        ADMIN_SESSION_TTL_SECONDS: '60',
      }),
    ).toEqual({
      credentials: { username: 'synthetic-admin', password: ` ${password} ` },
      sessionTtlSeconds: 60,
    })
    expect(readAdminAuthConfig({ ADMIN_SESSION_TTL_SECONDS: '604800' }).sessionTtlSeconds).toBe(
      604_800,
    )
  })

  it.each([
    [
      { ADMIN_USERNAME: 'synthetic-admin' },
      'ADMIN_USERNAME과 ADMIN_PASSWORD는 함께 설정해야 합니다.',
    ],
    [{ ADMIN_PASSWORD: password }, 'ADMIN_USERNAME과 ADMIN_PASSWORD는 함께 설정해야 합니다.'],
    [
      { ADMIN_USERNAME: 'synthetic-admin', ADMIN_PASSWORD: 'short-pw-01' },
      'ADMIN_PASSWORD는 12자 이상이어야 합니다.',
    ],
    ...['59', '604801', '1e3', ' 60', 'abc'].map((ttl) => [
      { ADMIN_SESSION_TTL_SECONDS: ttl },
      'ADMIN_SESSION_TTL_SECONDS는 60~604800 사이의 정수여야 합니다.',
    ]),
  ] as [Record<string, string>, string][])(
    '잘못된 조합·짧은 비밀번호·범위 밖 수명(%j)은 값 없이 설정 오류로 실패한다',
    (env, message) => {
      expect(() => readAdminAuthConfig(env)).toThrow(new ApiConfigError(message))
    },
  )
})
