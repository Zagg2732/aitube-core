// Postgres 쓰기 실행(dbWrite)과, 실패 시 출력해도 안전한 오류(DbWriteError).

type WriteRun<T> = () => Promise<T>
type ErrorWithCode = { code?: unknown; cause?: { code?: unknown } } | null

/** SQLSTATE(23505 등)·노드 오류 코드(ECONNREFUSED 등) 형식 */
const ERROR_CODE_PATTERN = /^[A-Z0-9_]+$/
const UNKNOWN_CODE = '알 수 없음'

/**
 * Postgres 쓰기 실패. CLI 출력에 SQL·바인딩값(저장 데이터)이 남지 않게 테이블·작업·오류 코드만 담는다(cause 없음).
 */
export class DbWriteError extends Error {
  readonly table: string
  readonly operation: string
  readonly code: string

  constructor(table: string, operation: string, code: string) {
    super(`Postgres ${table} ${operation} 실패(코드 ${code})`)
    this.table = table
    this.operation = operation
    this.code = code
  }
}

/**
 * 쓰기(run)를 실행하고, 실패하면 출력해도 안전한 DbWriteError(테이블·작업·오류 코드만)로 바꿔 던진다.
 * 원래 오류(SQL·바인딩값 포함)는 버린다.
 */
export async function dbWrite<T>(table: string, operation: string, run: WriteRun<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw new DbWriteError(table, operation, pgErrorCode(error))
  }
}

/** pg 오류 코드(SQLSTATE 또는 ECONNREFUSED 등). Drizzle은 원래 오류를 cause에 둔다. 형식이 다르면 '알 수 없음'. */
export function pgErrorCode(error: unknown): string {
  const record = error as ErrorWithCode
  const code = record?.cause?.code ?? record?.code
  return typeof code === 'string' && ERROR_CODE_PATTERN.test(code) ? code : UNKNOWN_CODE
}
