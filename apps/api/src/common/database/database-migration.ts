import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import type { Database } from './database.module.js'

/**
 * apps/api/drizzle/. 이 파일 기준 상대 경로라 src(src/common/database/)와 빌드 결과(dist/common/database/)
 * 어디서 실행해도 같은 폴더를 가리킨다. 운영 이미지도 dist/와 drizzle/을 apps/api 아래 형제로 둬야 한다.
 */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../drizzle', import.meta.url))

/**
 * 커밋된 마이그레이션 SQL을 DatabaseModule의 DB(DATABASE_URL)에 적용한다(이미 적용된 것은 건너뜀).
 * 런타임 의존성(drizzle-orm·pg)만 쓰므로 drizzle-kit 없는 운영 이미지에서도 돈다.
 */
export function migrateDatabase(db: Database): Promise<void> {
  return migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
}
