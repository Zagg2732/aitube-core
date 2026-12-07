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
