import { describe, expect, it } from 'vitest'
import { DbWriteError, dbWrite } from '../../../src/common/database/db-write.js'

/** Drizzle처럼 SQL·바인딩값을 메시지에 담고 원래 pg 오류를 cause에 둔 합성 오류 */
const drizzleLike = (cause: unknown) =>
  Object.assign(new Error('Failed query: insert ... params: 합성 비공개 값'), { cause })

const caught = (run: () => Promise<unknown>) =>
  dbWrite('synthetic_table', 'upsert', run).catch((error: unknown) => error)

describe('Postgres 쓰기 실행(dbWrite)', () => {
  it('성공하면 결과를 그대로 돌려준다', async () => {
    expect(await dbWrite('synthetic_table', 'upsert', async () => 3)).toBe(3)
  })

  it('cause의 SQLSTATE를 꺼내 테이블·작업·코드만 담은 메시지로 바꾸고 cause는 붙이지 않는다', async () => {
    const error = await caught(async () => {
      throw drizzleLike({ code: '23503', detail: '합성 비공개 값' })
    })

    expect(error).toBeInstanceOf(DbWriteError)
    expect(error).toMatchObject({ table: 'synthetic_table', operation: 'upsert', code: '23503' })
    expect((error as Error).message).toBe('Postgres synthetic_table upsert 실패(코드 23503)')
    expect((error as Error).cause).toBeUndefined()
    expect(JSON.stringify(error)).not.toContain('합성 비공개 값')
  })

  it('cause가 없으면 오류 자체의 code(연결 오류 등)를 쓴다', async () => {
    const error = await caught(async () => {
      throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
        code: 'ECONNREFUSED',
      })
    })

    expect((error as DbWriteError).code).toBe('ECONNREFUSED')
  })

  it('코드가 없거나 형식이 다르면(소문자·공백 등) 알 수 없음으로 둔다', async () => {
    const codes = await Promise.all(
      [new Error('코드 없음'), drizzleLike({ code: 'bad code; drop' }), 'string-thrown', null].map(
        async (thrown) =>
          (
            (await caught(async () => {
              throw thrown
            })) as DbWriteError
          ).code,
      ),
    )

    expect(codes).toEqual(['알 수 없음', '알 수 없음', '알 수 없음', '알 수 없음'])
  })
})
