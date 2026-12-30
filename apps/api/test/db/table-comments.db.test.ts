// catalog·discovery·pipeline·search 스키마의 모든 일반 테이블에 COMMENT ON TABLE이 있는지 검증한다.
// npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

interface TableCommentRow {
  schema_name: string
  table_name: string
  comment: string | null
}

const TARGET_SCHEMAS = ['catalog', 'discovery', 'ops', 'pipeline', 'search'] as const

// 앱 기본값(사용자 개발 DB)으로 붙지 않도록, verify:db가 주입하는 전용 변수가 없으면 쿼리 전에 중단한다
const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl })

afterAll(async () => {
  await pool.end()
})

describe('DB 테이블 주석', () => {
  it('catalog·discovery·pipeline·search 스키마의 모든 일반 테이블에 비어 있지 않은 테이블 주석이 있다', async () => {
    const queryResult = await pool.query<TableCommentRow>(
      `SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        pg_catalog.obj_description(c.oid, 'pg_class') AS comment
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = ANY($1::text[])
        AND c.relkind IN ('r', 'p')
      ORDER BY n.nspname, c.relname`,
      [TARGET_SCHEMAS],
    )

    expect(queryResult.rows.length).toBeGreaterThan(0)

    const missingTables = queryResult.rows
      .filter((row) => !row.comment || row.comment.trim() === '')
      .map((row) => `${row.schema_name}.${row.table_name}`)
    expect(missingTables).toEqual([])
  })
})
