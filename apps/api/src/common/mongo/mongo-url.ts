// 데코레이터가 없는 파일이라 Node 타입 스트리핑으로 도는 수집 스크립트도 import할 수 있다(database-url.ts와 같은 패턴).

/** infra/compose.yaml mongo 서비스의 로컬 기본 접속 정보(DB 이름 aitube, 사용자는 admin DB에 생성됨) */
const DEFAULT_MONGODB_URI = 'mongodb://aitube:aitube_local@127.0.0.1:27017/aitube?authSource=admin'

export function mongoUrl(): string {
  return process.env.MONGODB_URI || DEFAULT_MONGODB_URI
}
