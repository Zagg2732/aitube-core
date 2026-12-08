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
}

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

/** DATABASE_URL. 형식은 드라이버가 판단한다 */
export function readDatabaseConfig(env: Env = process.env): DatabaseConfig {
  return { url: env.DATABASE_URL || DEFAULT_DATABASE_URL }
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
