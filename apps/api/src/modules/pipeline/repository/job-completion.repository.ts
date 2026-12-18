import type { TranscriptRepetition } from '@aitube/contracts'
import type {
  ClassificationResult,
  NormalizedSummary,
  NormalizedTranscript,
} from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { and, eq, getTableName, inArray } from 'drizzle-orm'
import {
  type Database,
  type DatabaseTransaction,
  DB,
} from '../../../common/database/database.module.js'
import { DbWriteError, pgErrorCode } from '../../../common/database/db-write.js'
import type { StoredReceipt } from '../domain/completion.js'
import {
  classificationRevisions,
  completionReceipts,
  dispatchOutbox,
  jobs,
  pipelineSettings,
  summaryRevisions,
  transcriptRevisions,
} from '../schema/pipeline.schema.js'
import {
  FINISHED_JOB_STATES,
  type LockedJob,
  lockedJobColumns,
  type NewJob,
  requeuedJobValues,
} from './pipeline.repository.js'

/** 판정에 넘기는 잠금 뒤 상태: 잡 행, 같은 세대 영수증, 현재 요약 모델 설정 */
export interface CompletionSnapshot {
  job: LockedJob | null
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
  /** 감지한 반복 구간. 정상 전사는 null */
  repetition: TranscriptRepetition | null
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

type ClassificationRevisionWrite = Omit<ClassificationResult, 'attempts'> & {
  kind: 'classify'
  generation: number
  leaseEpoch: number
  videoId: string
  digest: string
  workerId: string
}

/** complete 승인 때 쓰는 값(시각은 판정에 쓴 서버 시계 값) */
export interface CompletionWrite {
  revision: TranscribeRevisionWrite | SummaryRevisionWrite | ClassificationRevisionWrite
  leaseTokenHash: string
  at: Date
  followUp: NewJob | null
}

/** 판정: write면 쓰고 커밋, replay면 기존 영수증을 그대로, reject면 아무것도 쓰지 않는다 */
export type CompletionDecision<R> = { write: CompletionWrite } | { replay: true } | { reject: R }

export type CompletionResult<R> =
  | { receipt: ReceiptRow; created: boolean; followUpQueued: boolean }
  | { reject: R }

type CompletionDecider<R> = (
  snapshot: CompletionSnapshot,
) => CompletionDecision<R> | Promise<CompletionDecision<R>>

/** 영수증 테이블 행(전사·요약·분류 리비전 ID 중 하나만 채워진다) */
interface RawReceiptRow {
  jobKey: string
  generation: number
  leaseEpoch: number
  digest: string
  revisionId: number | null
  summaryRevisionId: number | null
  classificationRevisionId: number | null
  completedAt: Date
}

type ReceiptRevisionIds = Pick<
  RawReceiptRow,
  'revisionId' | 'summaryRevisionId' | 'classificationRevisionId'
>

const receiptColumns = {
  jobKey: completionReceipts.jobKey,
  generation: completionReceipts.generation,
  leaseEpoch: completionReceipts.leaseEpoch,
  digest: completionReceipts.digest,
  revisionId: completionReceipts.revisionId,
  summaryRevisionId: completionReceipts.summaryRevisionId,
  classificationRevisionId: completionReceipts.classificationRevisionId,
  completedAt: completionReceipts.completedAt,
}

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
   * 4. write면 리비전 INSERT(전사·요약·분류) → 영수증 INSERT → 잡 COMPLETED·lease 정리 → (후속 잡이 있으면) 후속 잡 INSERT,
   *    같은 키가 끝난(COMPLETED·FAILED·CANCELLED) 잡이면 새 세대·attempt 0으로 다시 대기(재전사 뒤 요약 재생성), 진행 중이면 그대로
   *    → 새로 만들었거나 다시 대기시켰을 때만 outbox INSERT → 커밋. 후속 잡 키는 파라미터와 1:1이라 이미 있는 잡의 파라미터는 다시 대조하지 않는다.
   * 어느 단계든 실패하면 전부 롤백된다. DB 오류는 DbWriteError(테이블·코드만)로 바꾼다.
   */
  async completeJob<R>(
    jobKey: string,
    generation: number,
    decide: CompletionDecider<R>,
  ): Promise<CompletionResult<R>> {
    try {
      return await this.#db.transaction(async (tx) => {
        const [job] = await tx
          .select(lockedJobColumns)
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
                classificationWorkerId: classificationRevisions.workerId,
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
              .leftJoin(
                classificationRevisions,
                eq(classificationRevisions.id, completionReceipts.classificationRevisionId),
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
                workerId: (storedRow.transcriptWorkerId ??
                  storedRow.summaryWorkerId ??
                  storedRow.classificationWorkerId) as string,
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
            followUpQueued: false,
          }
        }

        const { write } = decision
        const revisionIds = await insertCompletionRevision(tx, jobKey, write)
        const [receipt] = await tx
          .insert(completionReceipts)
          .values({
            jobKey,
            generation: write.revision.generation,
            leaseEpoch: write.revision.leaseEpoch,
            leaseTokenHash: write.leaseTokenHash,
            digest: write.revision.digest,
            ...revisionIds,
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
        let isFollowUpQueued = false
        if (write.followUp !== null) {
          const [followUp] = await tx
            .insert(jobs)
            .values(write.followUp)
            .onConflictDoUpdate({
              target: jobs.jobKey,
              set: requeuedJobValues(write.at),
              setWhere: inArray(jobs.state, FINISHED_JOB_STATES),
            })
            .returning({ jobKey: jobs.jobKey, generation: jobs.generation })
          if (followUp) {
            await tx.insert(dispatchOutbox).values(followUp)
            isFollowUpQueued = true
          }
        }
        return {
          receipt: toReceiptRow(receipt as NonNullable<typeof receipt>),
          created: true,
          followUpQueued: isFollowUpQueued,
        }
      })
    } catch (error) {
      if (error instanceof DbWriteError) throw error
      throw new DbWriteError(getTableName(jobs), 'complete', pgErrorCode(error))
    }
  }
}

async function insertCompletionRevision(
  tx: DatabaseTransaction,
  jobKey: string,
  write: CompletionWrite,
): Promise<Partial<ReceiptRevisionIds>> {
  const createdAt = write.at
  switch (write.revision.kind) {
    case 'transcribe': {
      const { kind: _kind, ...revision } = write.revision
      const [row] = await tx
        .insert(transcriptRevisions)
        .values({ jobKey, ...revision, createdAt })
        .returning({ id: transcriptRevisions.id })
      return { revisionId: (row as NonNullable<typeof row>).id }
    }
    case 'summarize': {
      const { kind: _kind, ...revision } = write.revision
      const [row] = await tx
        .insert(summaryRevisions)
        .values({ jobKey, ...revision, createdAt })
        .returning({ id: summaryRevisions.id })
      return { summaryRevisionId: (row as NonNullable<typeof row>).id }
    }
    case 'classify': {
      const { kind: _kind, ...revision } = write.revision
      const [row] = await tx
        .insert(classificationRevisions)
        .values({ jobKey, ...revision, createdAt })
        .returning({ id: classificationRevisions.id })
      return { classificationRevisionId: (row as NonNullable<typeof row>).id }
    }
  }
}

/** 영수증 행을 응답용 ReceiptRow로 변환한다(CHECK로 셋 중 정확히 하나가 채워진다) */
function toReceiptRow(row: RawReceiptRow): ReceiptRow {
  return {
    jobKey: row.jobKey,
    generation: row.generation,
    leaseEpoch: row.leaseEpoch,
    digest: row.digest,
    revisionId: (row.revisionId ?? row.summaryRevisionId ?? row.classificationRevisionId) as number,
    completedAt: row.completedAt,
  }
}
