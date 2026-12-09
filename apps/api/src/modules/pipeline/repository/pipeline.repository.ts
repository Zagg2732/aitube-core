import type { DispatchPayload } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { asc, eq, getTableName, isNull, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { DbWriteError, dbWrite, pgErrorCode } from '../../../common/database/db-write.js'
import { dispatchOutbox, jobs } from '../schema/pipeline.schema.js'

/** 새로 넣을 잡 1건(계약으로 검증된 파라미터와 그로부터 만든 결정적 job_key) */
export type NewJob = Pick<typeof jobs.$inferInsert, 'jobKey' | 'kind' | 'videoId' | 'params'>

/** 트랜잭션 콜백 안의 publish 실패 표시(DB 오류와 구분해 원래 오류를 그대로 다시 던진다) */
class PublishFailure {
  constructor(readonly error: unknown) {}
}

@Injectable()
export class PipelineRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 트랜잭션에서 jobs와 dispatch_outbox에 새 job을 넣는다.
   * 같은 job_key 동시 제출은 UNIQUE(job_key)에서 처리된다.
   */
  insertQueuedJob(job: NewJob): Promise<boolean> {
    return dbWrite(getTableName(jobs), '제출', () =>
      this.#db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(jobs)
          .values(job)
          .onConflictDoNothing({ target: jobs.jobKey })
          .returning({ jobKey: jobs.jobKey, generation: jobs.generation })
        if (!inserted) return false
        await tx.insert(dispatchOutbox).values(inserted)
        return true
      }),
    )
  }

  /**
   * 미발행 outbox 행을 한 트랜잭션에서 발행하고 relayed_at을 채운다. 발행한 행 수를 돌려준다.
   * 1. `SELECT … WHERE relayed_at IS NULL ORDER BY id LIMIT n FOR UPDATE SKIP LOCKED`: 다른 relay가 잠근 행은 건너뛰어
   *    두 relay가 같은 행을 동시에 발행하지 않고, 서로 기다리지도 않는다.
   * 2. 행마다 publish가 성공한 뒤에만 그 행의 relayed_at = NOW()를 쓴다.
   * 3. 커밋. publish나 기록·커밋이 실패하면 배치 전체가 롤백되어 relayed_at이 그대로 남고, 다음 주기에 같은 jobId로
   *    다시 발행된다.
   * publish 오류는 그대로 던지고(발행 계층이 정제), DB 오류는 DbWriteError로 바꾼다.
   */
  async relayPendingOutbox(
    limit: number,
    publish: (payload: DispatchPayload) => Promise<void>,
  ): Promise<number> {
    try {
      return await this.#db.transaction(async (tx) => {
        const pending = await tx
          .select({
            id: dispatchOutbox.id,
            jobKey: dispatchOutbox.jobKey,
            generation: dispatchOutbox.generation,
          })
          .from(dispatchOutbox)
          .where(isNull(dispatchOutbox.relayedAt))
          .orderBy(asc(dispatchOutbox.id))
          .limit(limit)
          .for('update', { skipLocked: true })
        for (const row of pending) {
          await publish({ jobKey: row.jobKey, generation: row.generation }).catch((error) => {
            throw new PublishFailure(error)
          })
          await tx
            .update(dispatchOutbox)
            .set({ relayedAt: sql`NOW()` })
            .where(eq(dispatchOutbox.id, row.id))
        }
        return pending.length
      })
    } catch (error) {
      if (error instanceof PublishFailure) throw error.error
      throw new DbWriteError(getTableName(dispatchOutbox), '발행 기록', pgErrorCode(error))
    }
  }
}
