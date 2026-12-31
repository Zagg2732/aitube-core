// 공용 설정(src/common/config): 기본값·범위 검증·드라이버 URI 그대로 전달·키 trim, 그리고 필요한 설정만 등록하는 모듈.
import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiConfigError,
  DEFAULT_DATABASE_URL,
  DEFAULT_MONGODB_URI,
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
  readRole,
  readYouTubeConfig,
} from '../../../src/common/config/api-config.js'
import {
  ApiConfigModule,
  DATABASE_CONFIG,
  HTTP_CONFIG,
  LEASE_CONFIG,
  MONGO_CONFIG,
  RECONCILE_CONFIG,
  REDIS_CONFIG,
  RELAY_CONFIG,
} from '../../../src/common/config/api-config.module.js'

describe('임베딩 서비스 설정(EMBEDDER_URL)', () => {
  it('http(s) URL의 origin만 남긴다(내부 compose 주소 그대로)', () => {
    expect(readEmbedderConfig({ EMBEDDER_URL: 'http://embedder:3300' })).toEqual({
      url: 'http://embedder:3300',
    })
    expect(readEmbedderConfig({ EMBEDDER_URL: ' https://e.invalid/ignored?x=1 ' })).toEqual({
      url: 'https://e.invalid',
    })
  })

  it.each([
    [{}, 'EMBEDDER_URL이 없습니다(검색·검색 색인은 임베딩 서비스 주소가 필수).'],
    ...['embedder:3300', 'ftp://e.invalid', 'http://user:synthetic-secret@e.invalid'].map((url) => [
      { EMBEDDER_URL: url },
      'EMBEDDER_URL은 사용자 정보 없는 http:// 또는 https:// URL이어야 합니다.',
    ]),
  ] as [Record<string, string>, string][])(
    '누락·형식 오류(%j)는 기본값으로 붙지 않고 값 없는 메시지로 실패한다',
    (env, message) => {
      expect(() => readEmbedderConfig(env)).toThrow(new ApiConfigError(message))
    },
  )
})

describe('검색 동시 실행 설정(QUERY_MAX_CONCURRENCY·QUERY_QUEUE_LIMIT·QUERY_QUEUE_TIMEOUT_MS)', () => {
  it('비면 동시 4·대기열 10·대기 1000ms이고, 경계 안 값은 그대로(대기열 0은 대기 없음), 밖은 실패한다', () => {
    expect(readQueryConcurrencyConfig({})).toEqual({
      maxConcurrency: 4,
      queueLimit: 10,
      queueTimeoutMs: 1000,
    })
    expect(
      readQueryConcurrencyConfig({
        QUERY_MAX_CONCURRENCY: '1',
        QUERY_QUEUE_LIMIT: '0',
        QUERY_QUEUE_TIMEOUT_MS: '10000',
      }),
    ).toEqual({ maxConcurrency: 1, queueLimit: 0, queueTimeoutMs: 10_000 })
    expect(() => readQueryConcurrencyConfig({ QUERY_MAX_CONCURRENCY: '65' })).toThrow(
      new ApiConfigError('QUERY_MAX_CONCURRENCY는 1~64 사이의 정수여야 합니다.'),
    )
    expect(() => readQueryConcurrencyConfig({ QUERY_QUEUE_LIMIT: '1001' })).toThrow(
      new ApiConfigError('QUERY_QUEUE_LIMIT는 0~1000 사이의 정수여야 합니다.'),
    )
    expect(() => readQueryConcurrencyConfig({ QUERY_QUEUE_TIMEOUT_MS: '99' })).toThrow(
      new ApiConfigError('QUERY_QUEUE_TIMEOUT_MS는 100~10000 사이의 정수여야 합니다.'),
    )
  })
})

describe('HTTP 설정(HOST·PORT)', () => {
  it('비어 있으면 127.0.0.1:3001, 값이 있으면 그대로 쓰고 PORT 0(임의 포트)과 65535를 허용한다', () => {
    expect(readHttpConfig({})).toEqual({ host: '127.0.0.1', port: 3001 })
    expect(readHttpConfig({ HOST: '', PORT: '' })).toEqual({ host: '127.0.0.1', port: 3001 })
    expect(readHttpConfig({ HOST: '0.0.0.0', PORT: '0' })).toEqual({ host: '0.0.0.0', port: 0 })
    expect(readHttpConfig({ PORT: '65535' }).port).toBe(65535)
  })

  // 정수 설정 공용 파서의 형식 오류는 여기 한 곳에서만 본다(다른 변수는 기본값·경계만)
  it.each(['65536', '-1', 'abc', '30.5', ' 3001', '0x10', '1e3'])(
    'PORT가 0~65535 정수가 아니면(%j) 원문 없이 설정 오류로 실패한다',
    (port) => {
      expect(() => readHttpConfig({ PORT: port })).toThrow(
        new ApiConfigError('PORT는 0~65535 사이의 정수여야 합니다.'),
      )
    },
  )
})

describe('DB·Mongo·YouTube 설정', () => {
  it('DB·Mongo URI는 비면 로컬 기본값, 있으면 드라이버가 받는 형식을 바꾸지 않고 그대로 넘긴다', () => {
    expect(readDatabaseConfig({})).toEqual({ url: DEFAULT_DATABASE_URL, poolMax: 10 })
    expect(readMongoConfig({ MONGODB_URI: '' })).toEqual({ uri: DEFAULT_MONGODB_URI })
    const socketDsn = 'postgresql://synth@/aitube?host=/var/run/postgresql'
    const multiHost =
      'mongodb://synth:p%40ss@h1.invalid:27017,h2.invalid:27018/aitube?replicaSet=rs0'
    expect(readDatabaseConfig({ DATABASE_URL: socketDsn }).url).toBe(socketDsn)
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
        poolMax: 10,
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
    [
      { ADMIN_USERNAME: 'synthetic-admin', ADMIN_PASSWORD: 'short-pw-01' },
      'ADMIN_PASSWORD는 12자 이상이어야 합니다.',
    ],
    ...['59', '604801'].map((ttl) => [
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

describe('자동화 토큰(AUTOMATION_API_TOKEN)', () => {
  it('비면 null(fail closed)이고, 32자 이상은 그대로 쓰며 31자·공백 문자 포함은 값 없이 설정 오류다', () => {
    expect(readAutomationAuthConfig({})).toEqual({ token: null })
    expect(readAutomationAuthConfig({ AUTOMATION_API_TOKEN: '' })).toEqual({ token: null })
    expect(readAutomationAuthConfig({ AUTOMATION_API_TOKEN: 'a'.repeat(32) })).toEqual({
      token: 'a'.repeat(32),
    })
    expect(() => readAutomationAuthConfig({ AUTOMATION_API_TOKEN: 'a'.repeat(31) })).toThrow(
      new ApiConfigError('AUTOMATION_API_TOKEN은 32자 이상이어야 합니다.'),
    )
    expect(() =>
      readAutomationAuthConfig({ AUTOMATION_API_TOKEN: ` ${'a'.repeat(32)}\n` }),
    ).toThrow(new ApiConfigError('AUTOMATION_API_TOKEN에 공백 문자가 들어 있습니다.'))
  })
})

describe('역할(ROLE)과 역할별 DB 풀', () => {
  it('ROLE은 비면 api이고 api·jobs만 받는다', () => {
    expect(readRole({})).toBe('api')
    expect(readRole({ ROLE: '' })).toBe('api')
    expect(readRole({ ROLE: 'api' })).toBe('api')
    expect(readRole({ ROLE: 'jobs' })).toBe('jobs')
  })

  it.each(['worker', 'JOBS'])('알 수 없는 ROLE(%j)은 값 없이 설정 오류로 실패한다', (role) => {
    expect(() => readRole({ ROLE: role })).toThrow(
      new ApiConfigError('ROLE은 api·jobs 중 하나여야 합니다.'),
    )
  })

  it('DB 풀 크기는 역할별 변수를 따르고 기본값은 api 10·jobs 2다', () => {
    expect(readDatabaseConfig({}).poolMax).toBe(10)
    expect(readDatabaseConfig({ ROLE: 'jobs' }).poolMax).toBe(2)
    const both = { DATABASE_POOL_MAX_API: '20', DATABASE_POOL_MAX_JOBS: '3' }
    expect(readDatabaseConfig(both).poolMax).toBe(20)
    expect(readDatabaseConfig({ ...both, ROLE: 'jobs' }).poolMax).toBe(3)
  })

  it.each([
    [{ DATABASE_POOL_MAX_API: '0' }, 'DATABASE_POOL_MAX_API는 1~100 사이의 정수여야 합니다.'],
    [{ DATABASE_POOL_MAX_API: '101' }, 'DATABASE_POOL_MAX_API는 1~100 사이의 정수여야 합니다.'],
    [
      { ROLE: 'jobs', DATABASE_POOL_MAX_JOBS: '0' },
      'DATABASE_POOL_MAX_JOBS는 1~100 사이의 정수여야 합니다.',
    ],
  ] as [Record<string, string>, string][])(
    '범위 밖 풀 크기(%j)는 DB 설정 오류다',
    (env, message) => {
      expect(() => readDatabaseConfig(env)).toThrow(new ApiConfigError(message))
    },
  )
})

describe('Redis·relay·reconciler 설정', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const secretUrl = 'redis://:synthetic-secret@127.0.0.1:1/0'

  it('REDIS_URL은 그대로 쓰고 명령 시간 제한 기본값은 5000ms다', () => {
    expect(readRedisConfig({ REDIS_URL: secretUrl })).toEqual({
      url: secretUrl,
      commandTimeoutMs: 5000,
    })
    expect(
      readRedisConfig({ REDIS_URL: 'rediss://h.invalid:6380', REDIS_COMMAND_TIMEOUT_MS: '100' }),
    ).toEqual({ url: 'rediss://h.invalid:6380', commandTimeoutMs: 100 })
  })

  it.each([
    [{}, 'REDIS_URL이 없습니다(jobs 역할은 Redis 설정이 필수).'],
    [{ REDIS_URL: '   ' }, 'REDIS_URL이 없습니다(jobs 역할은 Redis 설정이 필수).'],
    [
      { REDIS_URL: 'http://:synthetic-secret@h.invalid' },
      'REDIS_URL은 redis:// 또는 rediss:// URL이어야 합니다.',
    ],
    ...['redis://', 'redis://:synthetic-secret@', 'REDIS://:synthetic-secret@h.invalid:6379'].map(
      (url) => [{ REDIS_URL: url }, 'REDIS_URL은 redis:// 또는 rediss:// URL이어야 합니다.'],
    ),
    [
      { REDIS_URL: secretUrl, REDIS_COMMAND_TIMEOUT_MS: '99' },
      'REDIS_COMMAND_TIMEOUT_MS는 100~60000 사이의 정수여야 합니다.',
    ],
  ] as [Record<string, string>, string][])(
    'Redis 설정 누락·형식 오류(%j)는 기본값으로 붙지 않고 비밀번호 없는 메시지로 실패한다',
    (env, message) => {
      expect(() => readRedisConfig(env)).toThrow(new ApiConfigError(message))
    },
  )

  it('relay 주기·배치 크기는 기본 1000ms·50건이고 범위 밖은 실패한다', () => {
    expect(readRelayConfig({})).toEqual({ intervalMs: 1000, batchSize: 50 })
    expect(readRelayConfig({ RELAY_INTERVAL_MS: '100', RELAY_BATCH_SIZE: '1000' })).toEqual({
      intervalMs: 100,
      batchSize: 1000,
    })
    expect(() => readRelayConfig({ RELAY_INTERVAL_MS: '99' })).toThrow(
      new ApiConfigError('RELAY_INTERVAL_MS는 100~60000 사이의 정수여야 합니다.'),
    )
    expect(() => readRelayConfig({ RELAY_BATCH_SIZE: '0' })).toThrow(
      new ApiConfigError('RELAY_BATCH_SIZE는 1~1000 사이의 정수여야 합니다.'),
    )
  })

  it('reconciler 주기·고아 기준 시간은 기본 5분·30분이고 경계 안 값은 그대로, 밖은 실패한다', () => {
    expect(readReconcileConfig({})).toEqual({ intervalMs: 300_000, staleAfterMs: 1_800_000 })
    expect(
      readReconcileConfig({ RECONCILE_INTERVAL_MS: '1000', RECONCILE_STALE_AFTER_MS: '86400000' }),
    ).toEqual({ intervalMs: 1000, staleAfterMs: 86_400_000 })
    expect(() => readReconcileConfig({ RECONCILE_INTERVAL_MS: '3600001' })).toThrow(
      new ApiConfigError('RECONCILE_INTERVAL_MS는 1000~3600000 사이의 정수여야 합니다.'),
    )
    expect(() => readReconcileConfig({ RECONCILE_STALE_AFTER_MS: '59999' })).toThrow(
      new ApiConfigError('RECONCILE_STALE_AFTER_MS는 60000~86400000 사이의 정수여야 합니다.'),
    )
  })

  it('redis·relay·reconcile 설정은 요청한 컨텍스트에서만 만들고, 누락이면 컨텍스트 생성이 실패한다', async () => {
    vi.stubEnv('REDIS_URL', '')
    await expect(
      Test.createTestingModule({ imports: [ApiConfigModule.forFeature('redis')] }).compile(),
    ).rejects.toThrow('REDIS_URL이 없습니다')

    const database = await Test.createTestingModule({
      imports: [ApiConfigModule.forFeature('database')],
    }).compile()
    try {
      expect(() => database.get(REDIS_CONFIG)).toThrow()
      expect(() => database.get(RELAY_CONFIG)).toThrow()
      expect(() => database.get(RECONCILE_CONFIG)).toThrow()
    } finally {
      await database.close()
    }
  })
})

describe('워커 lease 설정(LEASE_TTL_MS·JOB_DEADLINE_TRANSCRIBE_MS·JOB_DEADLINE_SUMMARIZE_MS)', () => {
  it('비면 TTL 60초, 전사·요약 절대 기한 각 30분이다', () => {
    expect(readLeaseConfig({})).toEqual({
      ttlMs: 60_000,
      deadlineMs: { transcribe: 1_800_000, summarize: 1_800_000 },
    })
  })

  it('범위 안 값은 그대로 쓰고 종류별 기한을 따로 받는다', () => {
    expect(
      readLeaseConfig({
        LEASE_TTL_MS: '10000',
        JOB_DEADLINE_TRANSCRIBE_MS: '3600000',
        JOB_DEADLINE_SUMMARIZE_MS: '60000',
      }),
    ).toEqual({ ttlMs: 10_000, deadlineMs: { transcribe: 3_600_000, summarize: 60_000 } })
  })

  it.each([
    [{ LEASE_TTL_MS: '9999' }, 'LEASE_TTL_MS는 10000~600000 사이의 정수여야 합니다.'],
    [{ LEASE_TTL_MS: '600001' }, 'LEASE_TTL_MS는 10000~600000 사이의 정수여야 합니다.'],
    [
      { JOB_DEADLINE_TRANSCRIBE_MS: '59999' },
      'JOB_DEADLINE_TRANSCRIBE_MS는 60000~86400000 사이의 정수여야 합니다.',
    ],
    [
      { JOB_DEADLINE_SUMMARIZE_MS: '86400001' },
      'JOB_DEADLINE_SUMMARIZE_MS는 60000~86400000 사이의 정수여야 합니다.',
    ],
    [
      { LEASE_TTL_MS: '120000', JOB_DEADLINE_SUMMARIZE_MS: '120000' },
      'JOB_DEADLINE_SUMMARIZE_MS는 LEASE_TTL_MS보다 커야 합니다.',
    ],
  ])('범위 밖·기한 ≤ TTL이면 값 없이 기동 실패한다(fail-closed): %j', (env, message) => {
    expect(() => readLeaseConfig(env)).toThrow(new ApiConfigError(message))
  })

  it("forFeature('lease')만 LEASE_CONFIG를 만들고, 잘못된 값이면 모듈 생성이 실패한다", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ApiConfigModule.forFeature('lease')],
    }).compile()
    expect(moduleRef.get(LEASE_CONFIG)).toEqual(readLeaseConfig({}))
    await moduleRef.close()

    vi.stubEnv('LEASE_TTL_MS', '1')
    try {
      await expect(
        Test.createTestingModule({ imports: [ApiConfigModule.forFeature('lease')] }).compile(),
      ).rejects.toThrow('LEASE_TTL_MS는')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
