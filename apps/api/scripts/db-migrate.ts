// apps/api/drizzle/의 마이그레이션 SQL을 DATABASE_URL에 적용한다(이미 적용된 것은 건너뜀).
// 런타임 의존성(drizzle-orm·pg)만 쓰므로 drizzle-kit이 없는 운영 이미지에서도 돈다.
// 실행: npm run db:migrate (루트 .env.local의 DATABASE_URL을 읽고, 없으면 로컬 Compose 기본값)
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { databaseUrl } from '../src/common/database/database-url.ts'

const pool = new pg.Pool({ connectionString: databaseUrl() })
try {
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
  })
  console.log('마이그레이션 적용 완료')
} finally {
  await pool.end()
}
