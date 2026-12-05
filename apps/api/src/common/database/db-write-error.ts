// Postgres 쓰기 오류를 출력해도 안전한 형태로 바꾼다. 데코레이터가 없는 파일이라 Node 타입 스트리핑으로 도는 스크립트도 import할 수 있다.

/**
 * Postgres 쓰기 실패. CLI 출력에 SQL·바인딩값(저장 데이터)이 남지 않게 테이블·작업·오류 코드만 담는다(cause 없음).
 */
export class DbWriteError extends Error {
  constructor(
    readonly table: string,
    readonly operation: string,
    readonly code: string,
  ) {
    super(`Postgres ${table} ${operation} 실패(코드 ${code})`)
  }
}

/** run의 예외를 DbWriteError로 바꿔 던진다. 원래 오류(SQL·바인딩값 포함)는 버린다. */
export async function withDbWriteError<T>(
  table: string,
  operation: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw new DbWriteError(table, operation, errorCode(error))
  }
}

/** pg 오류 코드(SQLSTATE 또는 ECONNREFUSED 등). Drizzle은 원래 오류를 cause에 둔다. */
function errorCode(error: unknown): string {
  const record = error as { code?: unknown; cause?: { code?: unknown } } | null
  const code = record?.cause?.code ?? record?.code
  return typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? code : '알 수 없음'
}
