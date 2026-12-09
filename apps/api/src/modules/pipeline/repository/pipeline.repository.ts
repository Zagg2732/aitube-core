import { Inject, Injectable } from '@nestjs/common'
import { getTableName } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { dispatchOutbox, jobs } from '../schema/pipeline.schema.js'

/** 새로 넣을 잡 1건(계약으로 검증된 파라미터와 그로부터 만든 결정적 job_key) */
export type NewJob = Pick<typeof jobs.$inferInsert, 'jobKey' | 'kind' | 'videoId' | 'params'>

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
}
