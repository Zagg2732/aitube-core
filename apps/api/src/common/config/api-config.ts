// API 환경 설정: process.env를 읽는 유일한 위치(docs/standards/backend-structure.md §5).
// 각 함수는 자기 설정만 읽는다(환경 전체를 한 번에 검증하지 않음). env 인자로 순수 테스트가 가능하다.

type Env = Readonly<Record<string, string | undefined>>
type IntRange = readonly [min: number, max: number]

/** 프로세스 역할: api(HTTP 서버, relay 없음) · jobs(HTTP 없음, outbox relay·reconciler 실행) */
export type Role = (typeof ROLES)[number]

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

export interface RedisConfig {
  /** ioredis에 넘기는 redis:// 또는 rediss:// URL(비밀번호 포함 가능: 로그·오류에 싣지 않는다) */
  readonly url: string
  /** 명령 응답·발행 대기 상한(ms). 넘기면 발행 실패로 보고 배치를 롤백한다 */
  readonly commandTimeoutMs: number
}

export interface RelayConfig {
  /** outbox 폴링 주기(ms) */
  readonly intervalMs: number
  /** 한 트랜잭션에서 잠그고 발행하는 최대 행 수 */
  readonly batchSize: number
}

export interface ReconcileConfig {
  /** 고아 잡 점검 주기(ms) */
  readonly intervalMs: number
  /** 마지막 변경(updated_at) 뒤 이만큼 지난 잡만 고아 후보로 본다(ms) */
  readonly staleAfterMs: number
}

export interface LeaseConfig {
  /** lease 수명(ms). claim·heartbeat가 now + ttlMs(절대 기한 이내)로 정한다 */
  readonly ttlMs: number
  /** 잡 종류별 절대 기한(ms). claim 때 now + 값으로 정하고 연장하지 않는다 */
  readonly deadlineMs: Readonly<{ transcribe: number; summarize: number }>
}

export interface EmbedderConfig {
  /** 임베딩 서비스(apps/embedder) 기준 URL. 운영은 compose 내부 네트워크의 http://embedder:3300 */
  readonly url: string
}

/** 공개 검색(ROLE=api) 동시 실행 한도: 넘친 요청은 FIFO 대기열에서 기다리고, 대기열이 차거나 기다림이 길면 503 */
export interface QueryConcurrencyConfig {
  /** 동시에 실행하는 검색 수 */
  readonly maxConcurrency: number
  /** 자리를 기다릴 수 있는 검색 수(0이면 대기 없이 바로 503) */
  readonly queueLimit: number
  /** 대기열에서 기다리는 최대 시간(ms) */
  readonly queueTimeoutMs: number
}

export interface MongoConfig {
  /** 드라이버(mongodb)에 그대로 넘기는 URI */
  readonly uri: string
}

export interface YouTubeConfig {
  readonly apiKey: string | null
}

export interface AdminCredentials {
  readonly username: string
  readonly password: string
}

export interface AutomationAuthConfig {
  /** 자동화 소비자(n8n) 토큰. 비면 null: 그 경로는 모두 401(fail closed) */
  readonly token: string | null
}

export interface AdminAuthConfig {
  /** 둘 다 설정되지 않으면 null: 로그인할 수 없고 관리자 경로는 모두 401(fail closed) */
  readonly credentials: AdminCredentials | null
  readonly sessionTtlSeconds: number
}

const ROLES = ['api', 'jobs'] as const
const DEFAULT_ROLE: Role = 'api'

/** 로컬 루프백 기본 주소 */
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3001
// biome-ignore-start lint/style/noMagicNumbers: 이름 상수의 범위·단위 계산(code-style 3.7 준수)
const PORT_RANGE: IntRange = [0, 65_535]

/** infra/compose.yaml의 로컬 기본 접속 정보 */
export const DEFAULT_DATABASE_URL = 'postgres://aitube:aitube_local@127.0.0.1:5432/aitube'
/** infra/compose.yaml mongo 서비스의 로컬 기본 접속 정보(DB 이름 aitube, 사용자는 admin DB에 생성됨) */
export const DEFAULT_MONGODB_URI =
  'mongodb://aitube:aitube_local@127.0.0.1:27017/aitube?authSource=admin'

/** 역할별 DB 풀 기본 크기. jobs는 relay 한 배치·reconciler·수집 예약 실행기가 연결을 나눠 쓴다(모자라면 풀이 차례로 기다리게 한다) */
const DEFAULT_DATABASE_POOL_MAX: Readonly<Record<Role, number>> = { api: 10, jobs: 2 }
const DATABASE_POOL_MAX_RANGE: IntRange = [1, 100]

const DEFAULT_REDIS_COMMAND_TIMEOUT_MS = 5000
const REDIS_COMMAND_TIMEOUT_RANGE: IntRange = [100, 60_000]

const DEFAULT_RELAY_INTERVAL_MS = 1000
const DEFAULT_RELAY_BATCH_SIZE = 50
const RELAY_INTERVAL_RANGE: IntRange = [100, 60_000]
const RELAY_BATCH_SIZE_RANGE: IntRange = [1, 1000]

const DEFAULT_RECONCILE_INTERVAL_MS = 5 * 60_000
const DEFAULT_RECONCILE_STALE_AFTER_MS = 30 * 60_000
const RECONCILE_INTERVAL_RANGE: IntRange = [1000, 60 * 60_000]
const RECONCILE_STALE_AFTER_RANGE: IntRange = [60_000, 24 * 60 * 60_000]

const DEFAULT_LEASE_TTL_MS = 60_000
const DEFAULT_JOB_DEADLINE_MS = 30 * 60_000
const LEASE_TTL_RANGE: IntRange = [10_000, 10 * 60_000]
const JOB_DEADLINE_RANGE: IntRange = [60_000, 24 * 60 * 60_000]

/**
 * 검색 동시 실행 기본값(LOAD-2 운영 시험): 포화 처리량 약 11건/초 × 처리 약 0.25초 ≈ 2.75에 embedder 대기 몫을 더해 4,
 * 대기 1초 = SLO 1.5초 − 처리 p95 약 0.25초, 대기열 10 = 처리량 11건/초 × 대기 1초
 */
const DEFAULT_QUERY_MAX_CONCURRENCY = 4
const DEFAULT_QUERY_QUEUE_LIMIT = 10
const DEFAULT_QUERY_QUEUE_TIMEOUT_MS = 1000
const QUERY_MAX_CONCURRENCY_RANGE: IntRange = [1, 64]
const QUERY_QUEUE_LIMIT_RANGE: IntRange = [0, 1000]
const QUERY_QUEUE_TIMEOUT_RANGE: IntRange = [100, 10_000]

/** 관리자 세션 기본 수명(8시간)과 허용 범위(1분~7일) */
const DEFAULT_ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60
const ADMIN_SESSION_TTL_RANGE: IntRange = [60, 7 * 24 * 60 * 60]
// biome-ignore-end lint/style/noMagicNumbers: 이름 상수 구간 끝
const ADMIN_PASSWORD_MIN_LENGTH = 12
/** 자동화 토큰 최소 길이(openssl rand -hex 32는 64자) */
const AUTOMATION_API_TOKEN_MIN_LENGTH = 32
/** 토큰에 들어 있으면 안 되는 공백 문자(복사·붙여넣기 실수) */
const WHITESPACE_PATTERN = /\s/

/** 정수 설정 값: 10진 숫자만(부호·소수점·지수·공백 없음) */
const DECIMAL_DIGITS_PATTERN = /^\d+$/

/** 설정 값 오류. 메시지에 환경 변수 원문을 싣지 않는다 */
export class ApiConfigError extends Error {}

export function readHttpConfig(env: Env = process.env): HttpConfig {
  return {
    host: env.HOST || DEFAULT_HOST,
    port: readIntInRange(env, 'PORT', DEFAULT_PORT, PORT_RANGE),
  }
}

/** ROLE. 비면 api, api·jobs 외의 값은 기동 실패(값은 메시지에 싣지 않는다) */
export function readRole(env: Env = process.env): Role {
  const raw = env.ROLE || DEFAULT_ROLE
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
  // ioredis는 파싱 못 한 URL을 원문(비밀번호 포함)을 담은 TypeError로 던지므로 여기서 먼저 거른다(워커와 같은 규칙).
  // 원문 소문자 rediss://일 때만 TLS를 켜므로 스킴은 원문 그대로 비교한다.
  const hasScheme = url.startsWith('redis://') || url.startsWith('rediss://')
  if (!hasScheme || !URL.parse(url)?.hostname) {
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

/** reconciler(ROLE=jobs) 점검 주기와 고아 후보 기준 시간 */
export function readReconcileConfig(env: Env = process.env): ReconcileConfig {
  return {
    intervalMs: readIntInRange(
      env,
      'RECONCILE_INTERVAL_MS',
      DEFAULT_RECONCILE_INTERVAL_MS,
      RECONCILE_INTERVAL_RANGE,
    ),
    staleAfterMs: readIntInRange(
      env,
      'RECONCILE_STALE_AFTER_MS',
      DEFAULT_RECONCILE_STALE_AFTER_MS,
      RECONCILE_STALE_AFTER_RANGE,
    ),
  }
}

/** LEASE_TTL_MS와 잡 종류별 절대 기한(워커 claim·heartbeat, ROLE=api) */
export function readLeaseConfig(env: Env = process.env): LeaseConfig {
  const ttlMs = readIntInRange(env, 'LEASE_TTL_MS', DEFAULT_LEASE_TTL_MS, LEASE_TTL_RANGE)
  return {
    ttlMs,
    deadlineMs: {
      transcribe: readJobDeadline(env, 'JOB_DEADLINE_TRANSCRIBE_MS', ttlMs),
      summarize: readJobDeadline(env, 'JOB_DEADLINE_SUMMARIZE_MS', ttlMs),
    },
  }
}

/**
 * EMBEDDER_URL(필수, 기본값 없음: 공개 검색(ROLE=api)·검색 색인(ROLE=jobs·search CLI)이 읽는다). 내부 서비스라 http:// 도 받는다.
 * 경로·쿼리는 쓰지 않고 origin만 남긴다(호출 경로는 클라이언트가 붙인다). 오류 메시지에 값을 싣지 않는다
 */
export function readEmbedderConfig(env: Env = process.env): EmbedderConfig {
  const raw = env.EMBEDDER_URL?.trim()
  if (!raw)
    throw new ApiConfigError('EMBEDDER_URL이 없습니다(검색·검색 색인은 임베딩 서비스 주소가 필수).')
  const url = URL.parse(raw)
  const hasScheme = url?.protocol === 'http:' || url?.protocol === 'https:'
  if (url === null || !hasScheme || url.username !== '' || url.password !== '') {
    throw new ApiConfigError(
      'EMBEDDER_URL은 사용자 정보 없는 http:// 또는 https:// URL이어야 합니다.',
    )
  }
  return { url: url.origin }
}

/** QUERY_MAX_CONCURRENCY·QUERY_QUEUE_LIMIT·QUERY_QUEUE_TIMEOUT_MS(공개 검색, ROLE=api) */
export function readQueryConcurrencyConfig(env: Env = process.env): QueryConcurrencyConfig {
  return {
    maxConcurrency: readIntInRange(
      env,
      'QUERY_MAX_CONCURRENCY',
      DEFAULT_QUERY_MAX_CONCURRENCY,
      QUERY_MAX_CONCURRENCY_RANGE,
    ),
    queueLimit: readIntInRange(
      env,
      'QUERY_QUEUE_LIMIT',
      DEFAULT_QUERY_QUEUE_LIMIT,
      QUERY_QUEUE_LIMIT_RANGE,
    ),
    queueTimeoutMs: readIntInRange(
      env,
      'QUERY_QUEUE_TIMEOUT_MS',
      DEFAULT_QUERY_QUEUE_TIMEOUT_MS,
      QUERY_QUEUE_TIMEOUT_RANGE,
    ),
  }
}

/** MONGODB_URI. 형식은 드라이버가 판단한다 */
export function readMongoConfig(env: Env = process.env): MongoConfig {
  return { uri: env.MONGODB_URI || DEFAULT_MONGODB_URI }
}

export function readYouTubeConfig(env: Env = process.env): YouTubeConfig {
  return { apiKey: env.YOUTUBE_API_KEY?.trim() || null }
}

/**
 * ADMIN_USERNAME·ADMIN_PASSWORD(단일 관리자)와 ADMIN_SESSION_TTL_SECONDS.
 * 둘 다 비어 있으면 로그인을 끈다(credentials null). 하나만 있거나 비밀번호가 짧으면 설정 오류다.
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
  const sessionTtlSeconds = readIntInRange(
    env,
    'ADMIN_SESSION_TTL_SECONDS',
    DEFAULT_ADMIN_SESSION_TTL_SECONDS,
    ADMIN_SESSION_TTL_RANGE,
  )
  return {
    credentials: username !== null && password !== null ? { username, password } : null,
    sessionTtlSeconds,
  }
}

/**
 * AUTOMATION_API_TOKEN(자동화 소비자 하나의 Bearer 토큰, ROLE=api만 읽는다). 비면 null(경로 전부 401).
 * 공백 문자가 들어 있거나(복사 실수) 짧으면 설정 오류다. 오류 메시지에 값을 싣지 않는다.
 */
export function readAutomationAuthConfig(env: Env = process.env): AutomationAuthConfig {
  const token = env.AUTOMATION_API_TOKEN || null
  if (token !== null && WHITESPACE_PATTERN.test(token)) {
    throw new ApiConfigError('AUTOMATION_API_TOKEN에 공백 문자가 들어 있습니다.')
  }
  if (token !== null && [...token].length < AUTOMATION_API_TOKEN_MIN_LENGTH) {
    throw new ApiConfigError(
      `AUTOMATION_API_TOKEN은 ${AUTOMATION_API_TOKEN_MIN_LENGTH}자 이상이어야 합니다.`,
    )
  }
  return { token }
}

/** 비면 기본값, 아니면 범위 안 10진 정수만 받는다. 오류 메시지에 값을 싣지 않는다 */
function readIntInRange(env: Env, name: string, fallback: number, [min, max]: IntRange): number {
  const raw = env[name] || String(fallback)
  const value = Number(raw)
  if (!DECIMAL_DIGITS_PATTERN.test(raw) || value < min || value > max) {
    throw new ApiConfigError(`${name}는 ${min}~${max} 사이의 정수여야 합니다.`)
  }
  return value
}

/** 절대 기한은 lease 수명보다 길어야 한다(아니면 claim 직후 연장할 수 없는 lease가 된다) */
function readJobDeadline(env: Env, name: string, ttlMs: number): number {
  const value = readIntInRange(env, name, DEFAULT_JOB_DEADLINE_MS, JOB_DEADLINE_RANGE)
  if (value <= ttlMs) throw new ApiConfigError(`${name}는 LEASE_TTL_MS보다 커야 합니다.`)
  return value
}
