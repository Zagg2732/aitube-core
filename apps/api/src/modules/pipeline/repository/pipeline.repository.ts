import type { DispatchPayload, NormalizedTranscript } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, getTableName, isNull, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { DbWriteError, dbWrite, pgErrorCode } from '../../../common/database/db-write.js'
import type { LeaseState } from '../domain/lease.js'
import { dispatchOutbox, jobs, transcriptRevisions, workers } from '../schema/pipeline.schema.js'

export type NewJob = Pick<typeof jobs.$inferInsert, 'jobKey' | 'kind' | 'videoId' | 'params'>

type JobRow = typeof jobs.$inferSelect

/** claim·heartbeat·complete가 `FOR UPDATE`로 잠근 잡 행: lease 판정 값과 응답·결과 저장에 필요한 값 */
export type LockedJob = LeaseState & Pick<JobRow, 'jobKey' | 'kind' | 'videoId' | 'params'>

/** 잠근 행에 대한 판정: write면 그 값을 쓰고 커밋, reject면 아무것도 쓰지 않는다 */
export type LockedDecision<W, R> = { write: W } | { reject: R }

/** claim 성공 때 쓰는 값(시각은 판정에 쓴 서버 시계 값) */
export interface ClaimWrite {
  leaseTokenHash: string
  leaseOwner: string
  claimedAt: Date
  leaseExpiresAt: Date
  deadlineAt: Date
}

/** claim 성공 뒤의 잡(epoch·attempt는 증가 후 값) */
export type ClaimedJob = Pick<
  JobRow,
  'jobKey' | 'kind' | 'videoId' | 'params' | 'generation' | 'attempt' | 'leaseEpoch'
> & { leaseExpiresAt: Date; deadlineAt: Date }

/** heartbeat 성공 때 쓰는 값 */
export interface LeaseExtension {
  leaseExpiresAt: Date
  deadlineAt: Date
  at: Date
}

type ClaimDecider<R> = (
  job: LockedJob | null,
) => LockedDecision<ClaimWrite, R> | Promise<LockedDecision<ClaimWrite, R>>

type LeaseDecider<R> = (job: LockedJob | null) => LockedDecision<LeaseExtension, R>

type Publish = (payload: DispatchPayload) => Promise<void>

/** LockedJob 열(claim·heartbeat·complete 공용) */
export const lockedJobColumns = {
  jobKey: jobs.jobKey,
  kind: jobs.kind,
  videoId: jobs.videoId,
  params: jobs.params,
  state: jobs.state,
  generation: jobs.generation,
  leaseEpoch: jobs.leaseEpoch,
  leaseTokenHash: jobs.leaseTokenHash,
  leaseOwner: jobs.leaseOwner,
  leaseExpiresAt: jobs.leaseExpiresAt,
  deadlineAt: jobs.deadlineAt,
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
   * 잡 행을 `SELECT … FOR UPDATE`로 잠그고 decide(행 또는 null)의 판정대로 claim한다.
   * 잠금은 커밋까지 유지되므로 같은 잡의 동시 claim·heartbeat는 차례로 판정된다.
   * write면 `state = RUNNING, lease_epoch += 1, attempt += 1`과 새 토큰 해시·소유자·시각을 쓰고 증가 후 값을 돌려준다.
   * reject면 아무것도 쓰지 않고 reject를 돌려준다.
   */
  claimJob<R>(
    jobKey: string,
    decide: ClaimDecider<R>,
  ): Promise<{ claimed: ClaimedJob } | { reject: R }> {
    return dbWrite(getTableName(jobs), 'claim', () =>
      this.#db.transaction(async (tx) => {
        const [job] = await tx
          .select(lockedJobColumns)
          .from(jobs)
          .where(eq(jobs.jobKey, jobKey))
          .for('update')
        const decision = await decide(job ?? null)
        if ('reject' in decision) return { reject: decision.reject }
        const { write } = decision
        const [claimed] = await tx
          .update(jobs)
          .set({
            state: 'RUNNING',
            leaseEpoch: sql`${jobs.leaseEpoch} + 1`,
            attempt: sql`${jobs.attempt} + 1`,
            leaseTokenHash: write.leaseTokenHash,
            leaseOwner: write.leaseOwner,
            claimedAt: write.claimedAt,
            leaseExpiresAt: write.leaseExpiresAt,
            deadlineAt: write.deadlineAt,
            updatedAt: write.claimedAt,
          })
          .where(eq(jobs.jobKey, jobKey))
          .returning({
            jobKey: jobs.jobKey,
            kind: jobs.kind,
            videoId: jobs.videoId,
            params: jobs.params,
            generation: jobs.generation,
            attempt: jobs.attempt,
            leaseEpoch: jobs.leaseEpoch,
          })
        return {
          claimed: {
            ...(claimed as NonNullable<typeof claimed>),
            leaseExpiresAt: write.leaseExpiresAt,
            deadlineAt: write.deadlineAt,
          },
        }
      }),
    )
  }

  /**
   * 잡 행을 `SELECT … FOR UPDATE`로 잠그고 decide의 판정대로 lease 만료 시각만 연장한다(heartbeat).
   * claim과 같은 행 잠금을 쓰므로 재claim과 heartbeat가 겹쳐도 한쪽이 끝난 상태를 보고 판정한다.
   */
  extendLease<R>(
    jobKey: string,
    decide: LeaseDecider<R>,
  ): Promise<{ extended: LeaseExtension } | { reject: R }> {
    return dbWrite(getTableName(jobs), 'heartbeat', () =>
      this.#db.transaction(async (tx) => {
        const [job] = await tx
          .select(lockedJobColumns)
          .from(jobs)
          .where(eq(jobs.jobKey, jobKey))
          .for('update')
        const decision = decide(job ?? null)
        if ('reject' in decision) return { reject: decision.reject }
        await tx
          .update(jobs)
          .set({ leaseExpiresAt: decision.write.leaseExpiresAt, updatedAt: decision.write.at })
          .where(eq(jobs.jobKey, jobKey))
        return { extended: decision.write }
      }),
    )
  }

  /**
   * 전사 잡의 최신 세대 리비전 전사(정규화, ms). 리비전은 불변이라 잠그지 않는다.
   * summarize 잡은 그 전사 리비전을 쓰는 complete 트랜잭션에서만 만들어지므로 summarize 잡의 전사 키에는 리비전이 있다.
   */
  async loadLatestTranscript(transcriptJobKey: string): Promise<NormalizedTranscript> {
    const [revision] = await dbWrite(getTableName(transcriptRevisions), '조회', () =>
      this.#db
        .select({ transcript: transcriptRevisions.transcript })
        .from(transcriptRevisions)
        .where(eq(transcriptRevisions.jobKey, transcriptJobKey))
        .orderBy(desc(transcriptRevisions.generation))
        .limit(1),
    )
    return (revision as NonNullable<typeof revision>).transcript
  }

  /** 토큰 해시가 일치하고 폐기되지 않은(enabled) 워커의 ID. 없으면 null */
  async findEnabledWorkerId(tokenHash: string): Promise<string | null> {
    const [worker] = await dbWrite(getTableName(workers), '인증 조회', () =>
      this.#db
        .select({ workerId: workers.workerId })
        .from(workers)
        .where(and(eq(workers.tokenHash, tokenHash), eq(workers.enabled, true)))
        .limit(1),
    )
    return worker?.workerId ?? null
  }

  /** 워커를 등록한다(토큰 해시만 저장). 같은 ID가 이미 있으면(폐기 포함) false */
  async insertWorker(workerId: string, tokenHash: string): Promise<boolean> {
    const inserted = await dbWrite(getTableName(workers), '등록', () =>
      this.#db
        .insert(workers)
        .values({ workerId, tokenHash })
        .onConflictDoNothing({ target: workers.workerId })
        .returning({ workerId: workers.workerId }),
    )
    return inserted.length === 1
  }

  /** 활성 워커를 폐기한다(행은 남긴다). 없거나 이미 폐기됐으면 false */
  async revokeWorker(workerId: string, at: Date): Promise<boolean> {
    const revoked = await dbWrite(getTableName(workers), '폐기', () =>
      this.#db
        .update(workers)
        .set({ enabled: false, revokedAt: at })
        .where(and(eq(workers.workerId, workerId), eq(workers.enabled, true)))
        .returning({ workerId: workers.workerId }),
    )
    return revoked.length === 1
  }

  /**
   * 미발행 outbox 행을 한 트랜잭션에서 발행하고 relayed_at을 채운다. 발행한 행 수를 돌려준다.
   * 1. `SELECT … WHERE relayed_at IS NULL ORDER BY id LIMIT n FOR UPDATE SKIP LOCKED`: 다른 relay가 잠근 행은 건너뛰어
   *    두 relay가 같은 행을 동시에 발행하지 않고, 서로 기다리지도 않는다.
   * 2. 행마다 publish가 성공한 뒤에만 그 행의 relayed_at = NOW()를 쓴다.
   * 3. 커밋. publish나 기록·커밋이 실패하면 배치 전체가 롤백되어 relayed_at이 그대로 남고, 다음 주기에 같은 jobId로
   *    다시 발행된다.
   * 행의 job_key·generation은 jobs·outbox CHECK가 큐 페이로드 계약과 같게 보장하므로 다시 파싱하지 않는다.
   * publish 오류는 그대로 던지고(발행 계층이 정제), DB 오류는 DbWriteError로 바꾼다.
   */
  async relayPendingOutbox(limit: number, publish: Publish): Promise<number> {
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

/** 트랜잭션 콜백 안의 publish 실패 표시(DB 오류와 구분해 원래 오류를 그대로 다시 던진다) */
class PublishFailure {
  constructor(readonly error: unknown) {}
}
