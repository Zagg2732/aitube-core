const DEFAULT_API_BASE_URL = 'http://127.0.0.1:3001'

/** 서버 측 API 주소. API_BASE_URL이 없거나 공백뿐이면 로컬 기본 주소를 쓴다 */
export function resolveApiBaseUrl(): string {
  return process.env.API_BASE_URL?.trim() || DEFAULT_API_BASE_URL
}
