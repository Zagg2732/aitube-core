import {
  canonicalJson,
  type NormalizedSummary,
  type NormalizedTranscript,
} from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { and, eq, getTableName } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { DbWriteError, pgErrorCode } from '../../../common/database/db-write.js'
import type { StoredReceipt } from '../domain/completion.js'
import type { LeaseState } from '../domain/lease.js'
import {
  completionReceipts,
  dispatchOutbox,
  jobs,
  pipelineSettings,
  summaryRevisions,
  transcriptRevisions,
} from '../schema/pipeline.schema.js'
import type { NewJob } from './pipeline.repository.js'

type JobRow = typeof jobs.$inferSelect

/** complete가 `FOR UPDATE`로 잠근 잡 행 */
export type CompletionLockedJob = LeaseState &
  Pick<JobRow, 'jobKey' | 'kind' | 'videoId' | 'params'>

/** 판정에 넘기는 잠금 뒤 상태: 잡 행, 같은 세대 영수증, 현재 요약 모델 설정 */
export interface CompletionSnapshot {
  job: CompletionLockedJob | null
  receipt: StoredReceipt | null
  summaryModel: string
}

/** 저장된 완료 영수증(응답용) */
export interface ReceiptRow {
  jobKey: string
  generation: number
  leaseEpoch: number
  digest: string
  revisionId: number
  completedAt: Date
}

/** 전사 리비전 쓰기 값 */
export interface TranscribeRevisionWrite {
  kind: 'transcribe'
  generation: number
  leaseEpoch: number
  videoId: string
  whisperModel: string
  language: string
  transcript: NormalizedTranscript
  digest: string
  workerId: string
}

/** 요약 리비전 쓰기 값 */
export interface SummaryRevisionWrite {
  kind: 'summarize'
  generation: number
  leaseEpoch: number
  videoId: string
  summaryModel: string
  summary: NormalizedSummary
  digest: string
  workerId: string
}

/** complete 승인 때 쓰는 값(시각은 판정에 쓴 서버 시계 값) */
export type CompletionWrite =
  | {
      revision: TranscribeRevisionWrite
      leaseTokenHash: string
      at: Date
      /** 같은 트랜잭션에서 만들 후속 잡(이미 있으면 만들지 않는다) */
      followUp: NewJob
    }
  | {
      revision: SummaryRevisionWrite
      leaseTokenHash: string
      at: Date
      followUp: null
    }

/** 판정: write면 쓰고 커밋, replay면 기존 영수증을 그대로, reject면 아무것도 쓰지 않는다 */
export type CompletionDecision<R> = { write: CompletionWrite } | { replay: true } | { reject: R }

export type CompletionResult<R> =
  | { receipt: ReceiptRow; created: boolean; followUpCreated: boolean }
  | { reject: R }

/**
 * 후속 잡 job_key가 이미 있는데 파라미터가 다르다(다른 전사·요약 모델이 같은 키로 이어짐). 완료 트랜잭션을 롤백한다.
 * 메시지에는 job_key만 싣는다.
 */
export class FollowUpJobConflictError extends Error {
  constructor(readonly jobKey: string) {
    super(`후속 잡 job_key가 다른 파라미터의 잡과 겹칩니다: ${jobKey}`)
  }
}

const receiptColumns = {
  jobKey: completionReceipts.jobKey,
  generation: completionReceipts.generation,
  leaseEpoch: completionReceipts.leaseEpoch,
  digest: completionReceipts.digest,
  revisionId: completionReceipts.revisionId,
  summaryRevisionId: completionReceipts.summaryRevisionId,
  completedAt: completionReceipts.completedAt,
}

type RawReceiptRow = {
  jobKey: string
  generation: number
  leaseEpoch: number
  digest: string
  revisionId: number | null
  summaryRevisionId: number | null
  completedAt: Date
}

/** 영수증 행을 응답용 ReceiptRow로 변환한다(CHECK로 둘 중 정확히 하나가 채워진다) */
const toReceiptRow = (row: RawReceiptRow): ReceiptRow => ({
  jobKey: row.jobKey,
  generation: row.generation,
  leaseEpoch: row.leaseEpoch,
  digest: row.digest,
  revisionId: (row.revisionId ?? row.summaryRevisionId) as number,
  completedAt: row.completedAt,
})

/**
 * 잡 완료(complete) 저장. 결과 리비전·영수증·잡 상태·후속 잡·outbox를 한 트랜잭션에서 쓴다.
 * 리비전은 불변이라 UPDATE·DELETE 메서드가 없다.
 */
@Injectable()
export class JobCompletionRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 한 트랜잭션:
   * 1. 잡 행 `SELECT … FOR UPDATE`(claim·heartbeat·다른 complete와 같은 잠금이라 차례로 판정된다)
   * 2. 같은 세대 영수증(+ 리비전의 워커)과 현재 요약 모델 설정을 읽는다(잠금 뒤라 앞선 complete의 커밋을 본다)
   * 3. decide 판정 → reject면 아무것도 쓰지 않음, replay면 기존 영수증
   * 4. write면 리비전 INSERT(전사/요약) → 영수증 INSERT → 잡 COMPLETED·lease 정리 → (후속 잡이 있으면) 후속 잡 INSERT(ON CONFLICT DO NOTHING)
   *    → 새로 만들었을 때만 outbox INSERT → 커밋
   * 어느 단계든 실패하면 전부 롤백된다. DB 오류는 DbWriteError(테이블·코드만)로 바꾼다.
   */
  async completeJob<R>(
    jobKey: string,
    generation: number,
    decide: (
      snapshot: CompletionSnapshot,
    ) => CompletionDecision<R> | Promise<CompletionDecision<R>>,
  ): Promise<CompletionResult<R>> {
    try {
      return await this.#db.transaction(async (tx) => {
        const [job] = await tx
          .select({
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
          })
          .from(jobs)
          .where(eq(jobs.jobKey, jobKey))
          .for('update')
        const [storedRow] = job
          ? await tx
              .select({
                ...receiptColumns,
                leaseTokenHash: completionReceipts.leaseTokenHash,
                transcriptWorkerId: transcriptRevisions.workerId,
                summaryWorkerId: summaryRevisions.workerId,
              })
              .from(completionReceipts)
              .leftJoin(
                transcriptRevisions,
                eq(transcriptRevisions.id, completionReceipts.revisionId),
              )
              .leftJoin(
                summaryRevisions,
                eq(summaryRevisions.id, completionReceipts.summaryRevisionId),
              )
              .where(
                and(
                  eq(completionReceipts.jobKey, jobKey),
                  eq(completionReceipts.generation, generation),
                ),
              )
          : []
        const stored = storedRow
          ? {
              receipt: toReceiptRow(storedRow),
              stored: {
                leaseEpoch: storedRow.leaseEpoch,
                leaseTokenHash: storedRow.leaseTokenHash,
                digest: storedRow.digest,
                workerId: (storedRow.transcriptWorkerId ?? storedRow.summaryWorkerId) as string,
              },
            }
          : null
        const [settings] = await tx
          .select({ summaryModel: pipelineSettings.summaryModel })
          .from(pipelineSettings)
          .where(eq(pipelineSettings.id, 1))
        if (!settings)
          throw new DbWriteError(getTableName(pipelineSettings), '조회', '설정 행 없음')

        const decision = await decide({
          job: job ?? null,
          receipt: stored?.stored ?? null,
          summaryModel: settings.summaryModel,
        })
        if ('reject' in decision) return { reject: decision.reject }
        if ('replay' in decision) {
          return {
            receipt: (stored as NonNullable<typeof stored>).receipt,
            created: false,
            followUpCreated: false,
          }
        }

        const { write } = decision
        let revisionId: number | null = null
        let summaryRevisionId: number | null = null
        if (write.revision.kind === 'transcribe') {
          const { kind: _kind, ...revisionValues } = write.revision
          const [revision] = await tx
            .insert(transcriptRevisions)
            .values({ jobKey, ...revisionValues, createdAt: write.at })
            .returning({ id: transcriptRevisions.id })
          revisionId = (revision as NonNullable<typeof revision>).id
        } else {
          const { kind: _kind, ...revisionValues } = write.revision
          const [revision] = await tx
            .insert(summaryRevisions)
            .values({ jobKey, ...revisionValues, createdAt: write.at })
            .returning({ id: summaryRevisions.id })
          summaryRevisionId = (revision as NonNullable<typeof revision>).id
        }
        const [receipt] = await tx
          .insert(completionReceipts)
          .values({
            jobKey,
            generation: write.revision.generation,
            leaseEpoch: write.revision.leaseEpoch,
            leaseTokenHash: write.leaseTokenHash,
            digest: write.revision.digest,
            revisionId,
            summaryRevisionId,
            completedAt: write.at,
          })
          .returning(receiptColumns)
        await tx
          .update(jobs)
          .set({
            state: 'COMPLETED',
            leaseTokenHash: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            deadlineAt: null,
            updatedAt: write.at,
          })
          .where(eq(jobs.jobKey, jobKey))
        let followUpCreated = false
        if (write.followUp !== null) {
          const [followUp] = await tx
            .insert(jobs)
            .values(write.followUp)
            .onConflictDoNothing({ target: jobs.jobKey })
            .returning({ jobKey: jobs.jobKey, generation: jobs.generation })
          if (followUp) {
            await tx.insert(dispatchOutbox).values(followUp)
            followUpCreated = true
          } else {
            const [existing] = await tx
              .select({ params: jobs.params })
              .from(jobs)
              .where(eq(jobs.jobKey, write.followUp.jobKey))
            // jsonb는 키 순서를 바꾸므로 정규 JSON으로 비교한다
            if (canonicalJson(existing?.params ?? null) !== canonicalJson(write.followUp.params)) {
              throw new FollowUpJobConflictError(write.followUp.jobKey)
            }
          }
        }
        return {
          receipt: toReceiptRow(receipt as NonNullable<typeof receipt>),
          created: true,
          followUpCreated,
        }
      })
    } catch (error) {
      if (error instanceof FollowUpJobConflictError || error instanceof DbWriteError) throw error
      throw new DbWriteError(getTableName(jobs), 'complete', pgErrorCode(error))
    }
  }
}
