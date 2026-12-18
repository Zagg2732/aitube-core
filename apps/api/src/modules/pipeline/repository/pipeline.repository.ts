import type { TranscriptRepetition } from '@aitube/contracts'
import type {
  DispatchPayload,
  JobFailureKind,
  JobFailureStage,
  NormalizedSummary,
  NormalizedTranscript,
} from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import {
  and,
  asc,
  desc,
  eq,
  getTableName,
  inArray,
  isNull,
  lte,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { DbWriteError, dbWrite, pgErrorCode } from '../../../common/database/db-write.js'
import type { VideoJobStateEntry } from '../domain/collection-progress.js'
import type { FailureState } from '../domain/failure.js'
import type { VideoJobListRow } from '../domain/job-list.js'
import type { ClaimState } from '../domain/lease.js'
import {
  dispatchOutbox,
  type JobState,
  jobs,
  type PipelineJobKind,
  summaryRevisions,
  transcriptRevisions,
  workers,
} from '../schema/pipeline.schema.js'
import {
  type SummaryRevisionView,
  type TranscriptRevisionView,
  toSummaryRevisionView,
  toTranscriptRevisionView,
} from './video-result.mapper.js'

export type NewJob = Pick<typeof jobs.$inferInsert, 'jobKey' | 'kind' | 'videoId' | 'params'>

type JobRow = typeof jobs.$inferSelect

/** claim·heartbeat·complete가 `FOR UPDATE`로 잠근 잡 행: lease 판정 값과 응답·결과 저장에 필요한 값 */
export type LockedJob = ClaimState & Pick<JobRow, 'jobKey' | 'kind' | 'videoId' | 'params'>

/** fail이 잠근 잡 행: lease 판정 값과 기록된 실패(재전송 대조) */
export type FailureLockedJob = FailureState & Pick<JobRow, 'jobKey' | 'failedAt'>

/** 잠근 행에 대한 판정: write면 그 값을 쓰고 커밋, reject면 아무것도 쓰지 않는다 */
export type LockedDecision<W, R> = { write: W } | { reject: R }

/** 잡을 FAILED로 끝낼 때 쓰는 값(시각은 판정에 쓴 서버 시계 값). lease는 함께 정리한다 */
export interface JobFailureWrite {
  failureKind: JobFailureKind
  failureStage: JobFailureStage | null
  at: Date
}

/** claim 판정: 승인(write), 거절(reject), 또는 잡을 FAILED로 끝낸 뒤 거절(fail + reject) */
export type ClaimDecision<R> = LockedDecision<ClaimWrite, R> | { fail: JobFailureWrite; reject: R }

/** fail 판정: write면 FAILED로 끝내고, replay면 기존 기록을 그대로, reject면 아무것도 쓰지 않는다 */
export type FailDecision<R> = { write: JobFailureWrite } | { replay: true } | { reject: R }

/** FAILED로 기록된 잡(fail 응답용) */
export interface FailedJob {
  jobKey: string
  generation: number
  leaseEpoch: number
  failureKind: JobFailureKind
  failureStage: JobFailureStage | null
  failedAt: Date
}

/** 운영자 목록(jobs:failed)의 FAILED 잡 */
export type FailedJobSummary = Pick<JobRow, 'jobKey' | 'kind' | 'generation' | 'attempt'> & {
  failureKind: JobFailureKind
  failureStage: JobFailureStage | null
  failedAt: Date
}

/** 영상의 대표 잡 키(관리자 잡 목록과 같은 선택). 요약 잡이 없으면 summarize가 null */
export interface VideoJobKeys {
  transcribe: string
  summarize: string | null
}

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

type ClaimDecider<R> = (job: LockedJob | null) => ClaimDecision<R> | Promise<ClaimDecision<R>>

type FailDecider<R> = (job: FailureLockedJob | null) => FailDecision<R>

type LeaseDecider<R> = (job: LockedJob | null) => LockedDecision<LeaseExtension, R>

type Publish = (payload: DispatchPayload) => Promise<void>

/** 끝나지 않은(비종료) 상태: reconciler 후보와 복구 조건, 재전사를 막는 요약 상태 */
const ACTIVE_JOB_STATES = ['QUEUED', 'RUNNING'] as const satisfies readonly JobState[]
/** 끝난 상태: 재전사할 수 있는 전사 상태, 전사 완료가 새 세대로 다시 만드는 요약 상태(취소는 실패와 같게 본다) */
export const FINISHED_JOB_STATES = [
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const satisfies readonly JobState[]
/** 운영자 재시도(jobs:retry·관리자 재시도)로 새 세대 QUEUED로 되돌릴 수 있는 상태 */
const RETRYABLE_JOB_STATES = ['FAILED', 'CANCELLED'] as const satisfies readonly JobState[]

/** LockedJob 열(claim·heartbeat·complete 공용) */
export const lockedJobColumns = {
  jobKey: jobs.jobKey,
  kind: jobs.kind,
  videoId: jobs.videoId,
  params: jobs.params,
  state: jobs.state,
  generation: jobs.generation,
  attempt: jobs.attempt,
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

  /** 영상들의 대표 잡 상태(종류별 마지막 변경 잡, selectLatestJobPerVideo와 같은 선택). 잡이 없는 영상은 빠진다 */
  async listVideoJobStates(videoIds: readonly string[]): Promise<Map<string, VideoJobStateEntry>> {
    const states = new Map<string, VideoJobStateEntry>()
    if (videoIds.length === 0) return states
    const rows = await dbWrite(getTableName(jobs), '영상 잡 상태 조회', () =>
      this.#db
        .selectDistinctOn([jobs.videoId, jobs.kind], {
          videoId: jobs.videoId,
          kind: sql<Exclude<PipelineJobKind, 'classify'>>`${jobs.kind}`,
          state: jobs.state,
        })
        .from(jobs)
        .where(and(inArray(jobs.videoId, videoIds), ne(jobs.kind, 'classify')))
        .orderBy(jobs.videoId, jobs.kind, desc(jobs.updatedAt), asc(jobs.jobKey)),
    )
    for (const row of rows) {
      const entry = states.get(row.videoId) ?? { transcribe: null, summarize: null }
      entry[row.kind] = row.state
      states.set(row.videoId, entry)
    }
    return states
  }

  /**
   * 잡 행을 `SELECT … FOR UPDATE`로 잠그고 decide(행 또는 null)의 판정대로 claim한다.
   * 잠금은 커밋까지 유지되므로 같은 잡의 동시 claim·heartbeat는 차례로 판정된다.
   * write면 `state = RUNNING, lease_epoch += 1, attempt += 1`과 새 토큰 해시·소유자·시각을 쓰고 증가 후 값을 돌려준다.
   * fail이면 같은 트랜잭션에서 잡을 FAILED로 끝내고(lease 정리, 실패 kind·시각) reject를 돌려준다.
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
        if ('fail' in decision) {
          await tx.update(jobs).set(failedJobValues(decision.fail)).where(eq(jobs.jobKey, jobKey))
          return { reject: decision.reject }
        }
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
   * 잡 행을 `SELECT … FOR UPDATE`로 잠그고 decide의 판정대로 잡을 FAILED로 끝낸다(fail). claim·heartbeat·complete와 같은 잠금이다.
   * write면 lease를 정리하고 실패 kind·단계·시각을 쓴다. replay면 기존 기록을, reject면 아무것도 쓰지 않는다.
   */
  failJob<R>(
    jobKey: string,
    decide: FailDecider<R>,
  ): Promise<{ failed: FailedJob; created: boolean } | { reject: R }> {
    return dbWrite(getTableName(jobs), 'fail', () =>
      this.#db.transaction(async (tx) => {
        const [job] = await tx
          .select({
            ...lockedJobColumns,
            failureKind: jobs.failureKind,
            failureStage: jobs.failureStage,
            failedAt: jobs.failedAt,
          })
          .from(jobs)
          .where(eq(jobs.jobKey, jobKey))
          .for('update')
        const decision = decide(job ?? null)
        if ('reject' in decision) return { reject: decision.reject }
        // write·replay면 잡이 있고, replay면 jobs_failed_check가 실패 kind·시각을 보장한다
        const locked = job as NonNullable<typeof job>
        if ('replay' in decision) {
          return {
            failed: {
              jobKey,
              generation: locked.generation,
              leaseEpoch: locked.leaseEpoch,
              failureKind: locked.failureKind as JobFailureKind,
              failureStage: locked.failureStage,
              failedAt: locked.failedAt as Date,
            },
            created: false,
          }
        }
        const { write } = decision
        await tx.update(jobs).set(failedJobValues(write)).where(eq(jobs.jobKey, jobKey))
        return {
          failed: {
            jobKey,
            generation: locked.generation,
            leaseEpoch: locked.leaseEpoch,
            failureKind: write.failureKind,
            failureStage: write.failureStage,
            failedAt: write.at,
          },
          created: true,
        }
      }),
    )
  }

  /** FAILED 잡 목록(최근 실패 순). 운영자 CLI jobs:failed */
  async listFailedJobs(): Promise<FailedJobSummary[]> {
    const rows = await dbWrite(getTableName(jobs), '실패 목록 조회', () =>
      this.#db
        .select({
          jobKey: jobs.jobKey,
          kind: jobs.kind,
          generation: jobs.generation,
          attempt: jobs.attempt,
          failureKind: jobs.failureKind,
          failureStage: jobs.failureStage,
          failedAt: jobs.failedAt,
        })
        .from(jobs)
        .where(eq(jobs.state, 'FAILED'))
        .orderBy(desc(jobs.failedAt), asc(jobs.jobKey)),
    )
    // FAILED 행은 jobs_failed_check가 실패 kind·시각을 보장한다
    return rows as FailedJobSummary[]
  }

  /**
   * FAILED·CANCELLED 잡을 새 세대로 다시 대기시킨다(운영자 CLI jobs:retry·관리자 재시도). 한 트랜잭션에서
   * `state = QUEUED, attempt = 0, generation += 1`, 실패 기록 삭제와 새 세대의 outbox 1행을 쓴다.
   * 조건부 UPDATE(`WHERE state IN (FAILED, CANCELLED)`)가 행을 잠그므로 동시 재시도는 한 번만 성공한다. 그 밖이면(없음 포함) null
   */
  retryFailedJob(jobKey: string, at: Date): Promise<DispatchPayload | null> {
    return dbWrite(getTableName(jobs), '재시도', () =>
      this.#db.transaction(async (tx) => {
        const [retried] = await tx
          .update(jobs)
          .set(requeuedJobValues(at))
          .where(and(eq(jobs.jobKey, jobKey), inArray(jobs.state, RETRYABLE_JOB_STATES)))
          .returning({ jobKey: jobs.jobKey, generation: jobs.generation })
        if (!retried) return null
        await tx.insert(dispatchOutbox).values(retried)
        return retried
      }),
    )
  }

  /**
   * 끝난 전사 잡을 새 세대로 재전사한다.
   * 전사 행을 먼저 잠그는 것은 complete(전사 행 잠금 → 요약 잡 생성)와 같은 순서로 그 커밋 뒤의 요약 잡을 보기 위해서이고,
   * 요약 행까지 잠그는 것은 판정 뒤 커밋 전에 요약 재시도가 끼어 요약이 진행 중으로 바뀌는 것을 막기 위해서다
   */
  rerunTranscribeJob(jobKey: string, at: Date): Promise<DispatchPayload | null> {
    return dbWrite(getTableName(jobs), '재전사', () =>
      this.#db.transaction(async (tx) => {
        const [transcribe] = await tx
          .select({ videoId: jobs.videoId })
          .from(jobs)
          .where(
            and(
              eq(jobs.jobKey, jobKey),
              eq(jobs.kind, 'transcribe'),
              inArray(jobs.state, FINISHED_JOB_STATES),
            ),
          )
          .for('update')
        if (!transcribe) return null
        const summaries = await tx
          .select({ state: jobs.state })
          .from(jobs)
          .where(and(eq(jobs.videoId, transcribe.videoId), eq(jobs.kind, 'summarize')))
          .for('update')
        if (hasActiveJob(summaries)) return null

        const [rerun] = await tx
          .update(jobs)
          .set(requeuedJobValues(at))
          .where(eq(jobs.jobKey, jobKey))
          .returning({ jobKey: jobs.jobKey, generation: jobs.generation })
        const payload = rerun as NonNullable<typeof rerun>
        await tx.insert(dispatchOutbox).values(payload)
        return payload
      }),
    )
  }

  /**
   * 관리자 잡 목록(영상 1개 = 1행). 전사 잡이 있는 영상마다 종류별 마지막 변경 잡(전사·요약)을 묶어, 두 잡 중 늦은 변경 시각
   * 최신순으로 limit건을 준다. states가 있으면 두 잡 중 하나라도 그 상태인 영상만 준다.
   * 요약 잡은 전사 complete에서만 만들어지므로 요약 잡만 있는 영상은 없다.
   * 전사 반복은 전사 잡의 최신 세대 리비전 값이다(리비전이 없으면 null).
   */
  async listVideoJobs(
    states: readonly JobState[] | null,
    limit: number,
  ): Promise<VideoJobListRow[]> {
    const transcribe = selectLatestJobPerVideo(this.#db, 'transcribe')
    const summarize = selectLatestJobPerVideo(this.#db, 'summarize')
    const latestRepetition = this.#db
      .select({ repetition: transcriptRevisions.repetition })
      .from(transcriptRevisions)
      .where(eq(transcriptRevisions.jobKey, transcribe.jobKey))
      .orderBy(desc(transcriptRevisions.generation))
      .limit(1)
    const rows = await dbWrite(getTableName(jobs), '잡 목록 조회', () =>
      this.#db
        .select({
          videoId: transcribe.videoId,
          transcribe: {
            jobKey: transcribe.jobKey,
            state: transcribe.state,
            generation: transcribe.generation,
            attempt: transcribe.attempt,
            failureKind: transcribe.failureKind,
            failureStage: transcribe.failureStage,
            updatedAt: transcribe.updatedAt,
          },
          summarize: {
            jobKey: summarize.jobKey,
            state: summarize.state,
            generation: summarize.generation,
            attempt: summarize.attempt,
            failureKind: summarize.failureKind,
            failureStage: summarize.failureStage,
            updatedAt: summarize.updatedAt,
          },
          transcriptRepetition: sql<TranscriptRepetition | null>`(${latestRepetition})`,
        })
        .from(transcribe)
        .leftJoin(summarize, eq(summarize.videoId, transcribe.videoId))
        .where(
          states === null
            ? undefined
            : or(inArray(transcribe.state, states), inArray(summarize.state, states)),
        )
        .orderBy(
          desc(sql`GREATEST(${transcribe.updatedAt}, ${summarize.updatedAt})`),
          asc(transcribe.videoId),
        )
        .limit(limit),
    )
    // 전사 쪽은 NOT NULL 열이다(drizzle은 서브쿼리 from의 열을 nullable로 추론한다). 요약 쪽은 left join이라 짝이 없으면
    // drizzle이 객체 전체를 null로 준다
    return rows as VideoJobListRow[]
  }

  /**
   * 영상의 대표 잡 키: 관리자 잡 목록(listVideoJobs)과 같은 선택(selectLatestJobPerVideo, 종류별 마지막 변경 잡)이라
   * 목록 행과 결과 상세가 같은 잡을 가리킨다. 전사 잡이 없으면 null
   */
  async findVideoJobKeys(videoId: string): Promise<VideoJobKeys | null> {
    const transcribe = selectLatestJobPerVideo(this.#db, 'transcribe', videoId)
    const summarize = selectLatestJobPerVideo(this.#db, 'summarize', videoId)
    const [row] = await dbWrite(getTableName(jobs), '영상 잡 조회', () =>
      this.#db
        .select({ transcribe: transcribe.jobKey, summarize: summarize.jobKey })
        .from(transcribe)
        .leftJoin(summarize, eq(summarize.videoId, transcribe.videoId)),
    )
    // 전사 job_key는 NOT NULL 열이다(drizzle은 서브쿼리 from의 열을 nullable로 추론한다)
    return (row as VideoJobKeys | undefined) ?? null
  }

  /** 전사 잡의 리비전이 있는 세대(오름차순) */
  async listTranscriptGenerations(jobKey: string): Promise<number[]> {
    const rows = await dbWrite(getTableName(transcriptRevisions), '세대 조회', () =>
      this.#db
        .select({ generation: transcriptRevisions.generation })
        .from(transcriptRevisions)
        .where(eq(transcriptRevisions.jobKey, jobKey))
        .orderBy(asc(transcriptRevisions.generation)),
    )
    return rows.map((row) => row.generation)
  }

  /** 전사 잡의 한 세대 리비전. 세대는 listTranscriptGenerations가 준 값이고 리비전은 불변(삭제 경로 없음)이라 있다 */
  async loadTranscriptRevision(
    jobKey: string,
    generation: number,
  ): Promise<TranscriptRevisionView> {
    const [row] = await dbWrite(getTableName(transcriptRevisions), '조회', () =>
      this.#db
        .select({
          jobKey: transcriptRevisions.jobKey,
          generation: transcriptRevisions.generation,
          whisperModel: transcriptRevisions.whisperModel,
          language: transcriptRevisions.language,
          transcript: transcriptRevisions.transcript,
          repetition: transcriptRevisions.repetition,
          createdAt: transcriptRevisions.createdAt,
        })
        .from(transcriptRevisions)
        .where(
          and(
            eq(transcriptRevisions.jobKey, jobKey),
            eq(transcriptRevisions.generation, generation),
          ),
        ),
    )
    return toTranscriptRevisionView(row as NonNullable<typeof row>)
  }

  /** 요약 잡의 리비전이 있는 세대(오름차순) */
  async listSummaryGenerations(jobKey: string): Promise<number[]> {
    const rows = await dbWrite(getTableName(summaryRevisions), '세대 조회', () =>
      this.#db
        .select({ generation: summaryRevisions.generation })
        .from(summaryRevisions)
        .where(eq(summaryRevisions.jobKey, jobKey))
        .orderBy(asc(summaryRevisions.generation)),
    )
    return rows.map((row) => row.generation)
  }

  /** 요약 잡의 한 세대 리비전. 세대는 listSummaryGenerations가 준 값이고 리비전은 불변(삭제 경로 없음)이라 있다 */
  async loadSummaryRevision(jobKey: string, generation: number): Promise<SummaryRevisionView> {
    const [row] = await dbWrite(getTableName(summaryRevisions), '조회', () =>
      this.#db
        .select({
          jobKey: summaryRevisions.jobKey,
          generation: summaryRevisions.generation,
          summaryModel: summaryRevisions.summaryModel,
          summary: summaryRevisions.summary,
          createdAt: summaryRevisions.createdAt,
        })
        .from(summaryRevisions)
        .where(
          and(eq(summaryRevisions.jobKey, jobKey), eq(summaryRevisions.generation, generation)),
        ),
    )
    return toSummaryRevisionView(row as NonNullable<typeof row>)
  }

  /**
   * reconciler 고아 후보(관찰한 job_key·세대). 비종료(QUEUED·RUNNING)이고 now 기준 lease가 무효(없음·만료·절대 기한 경과)이며,
   * 마지막 변경이 staleBefore 이전이고, 미발행 outbox 행이 없는 잡(relay가 곧 발행할 잡은 제외)을 오래된 순으로 준다.
   */
  listOrphanCandidates(now: Date, staleBefore: Date): Promise<DispatchPayload[]> {
    return dbWrite(getTableName(jobs), '고아 후보 조회', () =>
      this.#db
        .select({ jobKey: jobs.jobKey, generation: jobs.generation })
        .from(jobs)
        .where(
          and(
            inArray(jobs.state, ACTIVE_JOB_STATES),
            isLeaseInvalidAt(now),
            lte(jobs.updatedAt, staleBefore),
            notExists(
              this.#db
                .select({ jobKey: dispatchOutbox.jobKey })
                .from(dispatchOutbox)
                .where(
                  and(eq(dispatchOutbox.jobKey, jobs.jobKey), isNull(dispatchOutbox.relayedAt)),
                ),
            ),
          ),
        )
        .orderBy(asc(jobs.updatedAt), asc(jobs.jobKey)),
    )
  }

  /**
   * 고아 잡을 새 세대로 다시 대기시킨다(reconciler). 한 트랜잭션에서 조건부 UPDATE(관찰한 세대 그대로·비종료·at 기준 lease 무효)로
   * `state = QUEUED, generation += 1`, lease 정리(attempt·epoch·claimed_at은 유지)와 새 세대의 outbox 1행을 쓴다.
   * 관찰 뒤 claim·complete·fail·다른 복구가 끼었으면 조건이 맞지 않아 아무것도 쓰지 않고 null이다. 쓰면 새 세대
   */
  requeueOrphanJob(observed: DispatchPayload, at: Date): Promise<number | null> {
    return dbWrite(getTableName(jobs), '고아 복구', () =>
      this.#db.transaction(async (tx) => {
        const [requeued] = await tx
          .update(jobs)
          .set({
            state: 'QUEUED',
            generation: sql`${jobs.generation} + 1`,
            leaseTokenHash: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            deadlineAt: null,
            updatedAt: at,
          })
          .where(isUnchangedOrphan(observed, at))
          .returning({ jobKey: jobs.jobKey, generation: jobs.generation })
        if (!requeued) return null
        await tx.insert(dispatchOutbox).values(requeued)
        return requeued.generation
      }),
    )
  }

  /**
   * 세대 상한의 고아 잡을 FAILED로 끝낸다(reconciler, outbox 없음). 조건은 requeueOrphanJob과 같고, 맞지 않으면 쓰지 않고 false
   */
  async failOrphanJob(observed: DispatchPayload, write: JobFailureWrite): Promise<boolean> {
    const failed = await dbWrite(getTableName(jobs), '고아 실패 종료', () =>
      this.#db
        .update(jobs)
        .set(failedJobValues(write))
        .where(isUnchangedOrphan(observed, write.at))
        .returning({ jobKey: jobs.jobKey }),
    )
    return failed.length === 1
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

  /** classify 잡은 요약 리비전을 쓰는 트랜잭션에서 생기므로 영상의 요약이 있다. */
  async loadLatestSummaryForClassification(
    videoId: string,
  ): Promise<Pick<NormalizedSummary, 'oneLine' | 'keyPoints'>> {
    const [summary] = await dbWrite(getTableName(summaryRevisions), '분류 입력 요약 조회', () =>
      this.#db
        .select({
          oneLine: sql<NormalizedSummary['oneLine']>`${summaryRevisions.summary}->>'oneLine'`,
          keyPoints: sql<NormalizedSummary['keyPoints']>`${summaryRevisions.summary}->'keyPoints'`,
        })
        .from(summaryRevisions)
        .where(eq(summaryRevisions.videoId, videoId))
        .orderBy(desc(summaryRevisions.createdAt), desc(summaryRevisions.id))
        .limit(1),
    )
    return summary as NonNullable<typeof summary>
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

/**
 * 끝난 잡을 새 세대·attempt 0으로 다시 대기시키는 열 값(운영자 재시도·재전사, 후속 요약 재생성, 재승인 수집 공용).
 * 실패 기록은 지운다(jobs_failure_cleared_check). lease는 끝난 행에서 이미 비어 있다(jobs_completed_lease_check·jobs_failed_check·jobs_cancelled_lease_check)
 */
export function requeuedJobValues(at: Date) {
  return {
    state: 'QUEUED' as const,
    attempt: 0,
    generation: sql`${jobs.generation} + 1`,
    failureKind: null,
    failureStage: null,
    failedAt: null,
    updatedAt: at,
  }
}

/**
 * 영상마다 그 종류의 마지막 변경 잡 하나(같은 시각이면 job_key 순). 별칭은 잡 종류다.
 * 관리자 잡 목록·결과 상세와 대표 요약 읽기(latest-summary.repository.ts, 공개 카탈로그)가 같은 대표 잡을 고르도록 함께 쓴다(videoId를 주면 그 영상만)
 */
export function selectLatestJobPerVideo(db: Database, kind: PipelineJobKind, videoId?: string) {
  return db
    .selectDistinctOn([jobs.videoId], {
      videoId: jobs.videoId,
      jobKey: jobs.jobKey,
      state: jobs.state,
      generation: jobs.generation,
      attempt: jobs.attempt,
      failureKind: jobs.failureKind,
      failureStage: jobs.failureStage,
      updatedAt: jobs.updatedAt,
    })
    .from(jobs)
    .where(and(eq(jobs.kind, kind), videoId === undefined ? undefined : eq(jobs.videoId, videoId)))
    .orderBy(jobs.videoId, desc(jobs.updatedAt), asc(jobs.jobKey))
    .as(`${kind}_job`)
}

/** 잡을 FAILED로 끝내는 열 값: lease 정리와 실패 기록(jobs_failed_check) */
function failedJobValues(write: JobFailureWrite) {
  return {
    state: 'FAILED' as const,
    leaseTokenHash: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    deadlineAt: null,
    failureKind: write.failureKind,
    failureStage: write.failureStage,
    failedAt: write.at,
    updatedAt: write.at,
  }
}

/** 끝나지 않은(QUEUED·RUNNING) 잡이 하나라도 있는지 */
function hasActiveJob(rows: readonly Pick<JobRow, 'state'>[]): boolean {
  const activeStates: readonly JobState[] = ACTIVE_JOB_STATES
  return rows.some((row) => activeStates.includes(row.state))
}

/** lease가 at 기준 무효: 없음(QUEUED)·만료·절대 기한 경과. 유효 조건(만료 시각 > at)의 반대다 */
function isLeaseInvalidAt(at: Date): SQL {
  return or(
    isNull(jobs.leaseExpiresAt),
    lte(jobs.leaseExpiresAt, at),
    lte(jobs.deadlineAt, at),
  ) as SQL
}

/** 관찰한 고아 잡이 그대로인지: 같은 세대·비종료·at 기준 lease 무효(그사이 claim·complete·fail·다른 복구가 없었다) */
function isUnchangedOrphan(observed: DispatchPayload, at: Date): SQL {
  return and(
    eq(jobs.jobKey, observed.jobKey),
    eq(jobs.generation, observed.generation),
    inArray(jobs.state, ACTIVE_JOB_STATES),
    isLeaseInvalidAt(at),
  ) as SQL
}

/** 트랜잭션 콜백 안의 publish 실패 표시(DB 오류와 구분해 원래 오류를 그대로 다시 던진다) */
class PublishFailure {
  constructor(readonly error: unknown) {}
}
