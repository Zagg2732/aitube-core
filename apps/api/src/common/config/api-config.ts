// API 환경 설정: process.env를 읽는 유일한 위치(docs/standards/backend-structure.md §5).
// 각 함수는 자기 설정만 읽는다(환경 전체를 한 번에 검증하지 않음). env 인자로 순수 테스트가 가능하다.

type Env = Readonly<Record<string, string | undefined>>

/** 로컬 루프백 기본 주소 */
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 3001
/** infra/compose.yaml의 로컬 기본 접속 정보 */
export const DEFAULT_DATABASE_URL = 'postgres://aitube:aitube_local@127.0.0.1:5432/aitube'
/** infra/compose.yaml mongo 서비스의 로컬 기본 접속 정보(DB 이름 aitube, 사용자는 admin DB에 생성됨) */
export const DEFAULT_MONGODB_URI =
  'mongodb://aitube:aitube_local@127.0.0.1:27017/aitube?authSource=admin'

export interface HttpConfig {
  readonly host: string
  readonly port: number
}

export interface DatabaseConfig {
  /** 드라이버(pg)에 그대로 넘기는 연결 문자열 */
  readonly url: string
  /** pg.Pool 최대 연결 수(역할별: DATABASE_POOL_MAX_API·DATABASE_POOL_MAX_JOBS) */
  readonly poolMax: number
}

/** 프로세스 역할: api(HTTP 서버, relay 없음) · jobs(HTTP 없음, outbox relay 실행) */
export const ROLES = ['api', 'jobs'] as const
export type Role = (typeof ROLES)[number]

/** 역할별 DB 풀 기본 크기. jobs는 relay 한 배치가 연결 1개를 쓴다 */
export const DEFAULT_DATABASE_POOL_MAX: Readonly<Record<Role, number>> = { api: 10, jobs: 2 }
const DATABASE_POOL_MAX_RANGE = [1, 100] as const

export interface RedisConfig {
  /** ioredis에 넘기는 redis:// 또는 rediss:// URL(비밀번호 포함 가능: 로그·오류에 싣지 않는다) */
  readonly url: string
  /** 명령 응답·발행 대기 상한(ms). 넘기면 발행 실패로 보고 배치를 롤백한다 */
  readonly commandTimeoutMs: number
}

export const DEFAULT_REDIS_COMMAND_TIMEOUT_MS = 5000
const REDIS_COMMAND_TIMEOUT_RANGE = [100, 60_000] as const

export interface RelayConfig {
  /** outbox 폴링 주기(ms) */
  readonly intervalMs: number
  /** 한 트랜잭션에서 잠그고 발행하는 최대 행 수 */
  readonly batchSize: number
}

export const DEFAULT_RELAY_INTERVAL_MS = 1000
export const DEFAULT_RELAY_BATCH_SIZE = 50
const RELAY_INTERVAL_RANGE = [100, 60_000] as const
const RELAY_BATCH_SIZE_RANGE = [1, 1000] as const

export interface LeaseConfig {
  /** lease 수명(ms). claim·heartbeat가 now + ttlMs(절대 기한 이내)로 정한다 */
  readonly ttlMs: number
  /** 잡 종류별 절대 기한(ms). claim 때 now + 값으로 정하고 연장하지 않는다 */
  readonly deadlineMs: Readonly<{ transcribe: number; summarize: number }>
}

export const DEFAULT_LEASE_TTL_MS = 60_000
export const DEFAULT_JOB_DEADLINE_MS = 30 * 60_000
const LEASE_TTL_RANGE = [10_000, 10 * 60_000] as const
const JOB_DEADLINE_RANGE = [60_000, 24 * 60 * 60_000] as const

export interface MongoConfig {
  /** 드라이버(mongodb)에 그대로 넘기는 URI */
  readonly uri: string
}

export interface YouTubeConfig {
  readonly apiKey: string | null
}

/** 관리자 세션 기본 수명(8시간)과 허용 범위(1분~7일) */
export const DEFAULT_ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60
const ADMIN_SESSION_TTL_RANGE = [60, 7 * 24 * 60 * 60] as const
/** 관리자 비밀번호 최소 길이 */
export const ADMIN_PASSWORD_MIN_LENGTH = 12

export interface AdminCredentials {
  readonly username: string
  readonly password: string
}

export interface AdminAuthConfig {
  /** 둘 다 설정되지 않으면 null: 로그인할 수 없고 관리자 경로는 모두 401(fail closed) */
  readonly credentials: AdminCredentials | null
  readonly sessionTtlSeconds: number
}

/** 설정 값 오류. 메시지에 환경 변수 원문을 싣지 않는다 */
export class ApiConfigError extends Error {}

export function readHttpConfig(env: Env = process.env): HttpConfig {
  const rawPort = env.PORT || String(DEFAULT_PORT)
  const port = /^\d+$/.test(rawPort) ? Number(rawPort) : Number.NaN
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new ApiConfigError('PORT는 0~65535 사이의 정수여야 합니다.')
  }
  return { host: env.HOST || DEFAULT_HOST, port }
}

/** 비면 기본값, 아니면 범위 안 정수만 받는다. 오류 메시지에 값을 싣지 않는다 */
function readIntInRange(
  env: Env,
  name: string,
  fallback: number,
  [min, max]: readonly [number, number],
): number {
  const raw = env[name] || String(fallback)
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ApiConfigError(`${name}는 ${min}~${max} 사이의 정수여야 합니다.`)
  }
  return value
}

/** ROLE. 비면 api, api·jobs 외의 값은 기동 실패(값은 메시지에 싣지 않는다) */
export function readRole(env: Env = process.env): Role {
  const raw = env.ROLE || 'api'
  if (!(ROLES as readonly string[]).includes(raw)) {
    throw new ApiConfigError(`ROLE은 ${ROLES.join('·')} 중 하나여야 합니다.`)
  }
  return raw as Role
}

/** DATABASE_URL(형식은 드라이버가 판단)과 현재 역할(ROLE)의 풀 크기 */
export function readDatabaseConfig(env: Env = process.env): DatabaseConfig {
  const role = readRole(env)
  const poolMax = readIntInRange(
    env,
    role === 'jobs' ? 'DATABASE_POOL_MAX_JOBS' : 'DATABASE_POOL_MAX_API',
    DEFAULT_DATABASE_POOL_MAX[role],
    DATABASE_POOL_MAX_RANGE,
  )
  return { url: env.DATABASE_URL || DEFAULT_DATABASE_URL, poolMax }
}

/**
 * REDIS_URL(필수, fail-closed: 로컬 기본값으로 붙지 않는다)과 REDIS_COMMAND_TIMEOUT_MS.
 * jobs 역할(relay)만 읽는다. 오류 메시지에 URL·비밀번호를 싣지 않는다.
 */
export function readRedisConfig(env: Env = process.env): RedisConfig {
  const url = env.REDIS_URL?.trim()
  if (!url) throw new ApiConfigError('REDIS_URL이 없습니다(jobs 역할은 Redis 설정이 필수).')
  if (!/^rediss?:\/\/\S+$/.test(url)) {
    throw new ApiConfigError('REDIS_URL은 redis:// 또는 rediss:// URL이어야 합니다.')
  }
  const commandTimeoutMs = readIntInRange(
    env,
    'REDIS_COMMAND_TIMEOUT_MS',
    DEFAULT_REDIS_COMMAND_TIMEOUT_MS,
    REDIS_COMMAND_TIMEOUT_RANGE,
  )
  return { url, commandTimeoutMs }
}

/** RELAY_INTERVAL_MS·RELAY_BATCH_SIZE */
export function readRelayConfig(env: Env = process.env): RelayConfig {
  return {
    intervalMs: readIntInRange(
      env,
      'RELAY_INTERVAL_MS',
      DEFAULT_RELAY_INTERVAL_MS,
      RELAY_INTERVAL_RANGE,
    ),
    batchSize: readIntInRange(
      env,
      'RELAY_BATCH_SIZE',
      DEFAULT_RELAY_BATCH_SIZE,
      RELAY_BATCH_SIZE_RANGE,
    ),
  }
}

/**
 * LEASE_TTL_MS·JOB_DEADLINE_TRANSCRIBE_MS·JOB_DEADLINE_SUMMARIZE_MS(워커 claim·heartbeat, ROLE=api).
 * 절대 기한은 lease 수명보다 길어야 한다(아니면 claim 직후 연장할 수 없는 lease가 된다).
 */
export function readLeaseConfig(env: Env = process.env): LeaseConfig {
  const ttlMs = readIntInRange(env, 'LEASE_TTL_MS', DEFAULT_LEASE_TTL_MS, LEASE_TTL_RANGE)
  const deadline = (name: string) => {
    const value = readIntInRange(env, name, DEFAULT_JOB_DEADLINE_MS, JOB_DEADLINE_RANGE)
    if (value <= ttlMs) throw new ApiConfigError(`${name}는 LEASE_TTL_MS보다 커야 합니다.`)
    return value
  }
  return {
    ttlMs,
    deadlineMs: {
      transcribe: deadline('JOB_DEADLINE_TRANSCRIBE_MS'),
      summarize: deadline('JOB_DEADLINE_SUMMARIZE_MS'),
    },
  }
}

/** MONGODB_URI. 형식은 드라이버가 판단한다 */
export function readMongoConfig(env: Env = process.env): MongoConfig {
  return { uri: env.MONGODB_URI || DEFAULT_MONGODB_URI }
}

/** YOUTUBE_API_KEY */
export function readYouTubeConfig(env: Env = process.env): YouTubeConfig {
  return { apiKey: env.YOUTUBE_API_KEY?.trim() || null }
}

/**
 * ADMIN_USERNAME·ADMIN_PASSWORD(단일 관리자)와 ADMIN_SESSION_TTL_SECONDS.
 * 둘 다 비어 있으면 로그인을 끈다(credentials null). 하나만 있거나 비밀번호가 짧거나 수명이 범위 밖이면 설정 오류다.
 * 비밀번호는 앞뒤 공백도 값으로 보고 자르지 않는다. 오류 메시지에 값을 싣지 않는다.
 */
export function readAdminAuthConfig(env: Env = process.env): AdminAuthConfig {
  const username = env.ADMIN_USERNAME?.trim() || null
  const password = env.ADMIN_PASSWORD || null
  if ((username === null) !== (password === null)) {
    throw new ApiConfigError('ADMIN_USERNAME과 ADMIN_PASSWORD는 함께 설정해야 합니다.')
  }
  if (password !== null && [...password].length < ADMIN_PASSWORD_MIN_LENGTH) {
    throw new ApiConfigError(`ADMIN_PASSWORD는 ${ADMIN_PASSWORD_MIN_LENGTH}자 이상이어야 합니다.`)
  }

  const rawTtl = env.ADMIN_SESSION_TTL_SECONDS || String(DEFAULT_ADMIN_SESSION_TTL_SECONDS)
  const ttl = /^\d+$/.test(rawTtl) ? Number(rawTtl) : Number.NaN
  const [min, max] = ADMIN_SESSION_TTL_RANGE
  if (!Number.isInteger(ttl) || ttl < min || ttl > max) {
    throw new ApiConfigError(`ADMIN_SESSION_TTL_SECONDS는 ${min}~${max} 사이의 정수여야 합니다.`)
  }

  return {
    credentials: username !== null && password !== null ? { username, password } : null,
    sessionTtlSeconds: ttl,
  }
}
