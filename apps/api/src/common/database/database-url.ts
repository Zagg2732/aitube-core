// 데코레이터가 없는 파일이라 Node 타입 스트리핑으로 도는 스크립트(scripts/db-migrate.ts)도 import할 수 있다.

/** Ticket 05 Compose(infra/compose.yaml)의 로컬 기본 접속 정보 */
const DEFAULT_DATABASE_URL = 'postgres://aitube:aitube_local@127.0.0.1:5432/aitube'

export function databaseUrl(): string {
  return process.env.DATABASE_URL || DEFAULT_DATABASE_URL
}
