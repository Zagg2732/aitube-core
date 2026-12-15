// 2차 승인 채널 수집의 잡 쓰기(수집 실행기 PipelineCollectionService, ROLE=jobs): 수집 영상의 전사 잡 생성과 승인 취소 시 대기 잡 취소.
// 큐에 직접 넣지 않고 잡과 같은 트랜잭션에 outbox 행만 쓴다(발행은 relay).
import {
  type DispatchPayload,
  type TranscribeJobParams,
  transcribeJobKey,
} from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { and, eq, getTableName, inArray } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { dispatchOutbox, jobs } from '../schema/pipeline.schema.js'
import { requeuedJobValues } from './pipeline.repository.js'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** 승인 채널 수집의 잡 생성 결과(영상 수): 새 전사 잡, 취소됐던 잡을 다시 대기시킨 영상, 이미 전사 잡이 있어 건너뜀 */
export interface CollectedJobCounts {
  created: number
  requeued: number
  skipped: number
}

@Injectable()
export class CollectionJobRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 승인 채널 수집이 고른 영상(최신순)의 전사 잡을 한 트랜잭션에서 만든다. 잡마다 outbox 1행을 같이 쓴다.
   * - 승인 취소로 CANCELLED가 된 그 영상들의 잡(전사·요약)은 새 세대 QUEUED로 되돌린다(재승인).
   * - 전사 잡이 이미 있는 영상(모델 무관)은 건너뛴다(재승인해도 재전사하지 않는다).
   * - 나머지 영상은 새 전사 잡을 넣는다. 같은 키 동시 제출은 UNIQUE(job_key)가 정리한다.
   */
  insertCollectedJobs(
    videoIds: readonly string[],
    whisperModel: string,
    at: Date,
  ): Promise<CollectedJobCounts> {
    return dbWrite(getTableName(jobs), '수집 잡 생성', () =>
      this.#db.transaction(async (tx) => {
        const counts: CollectedJobCounts = { created: 0, requeued: 0, skipped: 0 }
        if (videoIds.length === 0) return counts
        const requeuedVideos = await requeueCancelledJobs(tx, videoIds, at)
        const transcribedVideos = await findTranscribedVideos(tx, videoIds)
        for (const videoId of videoIds) {
          const outcome = transcribedVideos.has(videoId)
            ? classifyExistingVideo(requeuedVideos, videoId)
            : await insertTranscribeJob(tx, { videoId, whisperModel })
          counts[outcome] += 1
        }
        return counts
      }),
    )
  }

  /**
   * 승인 취소된 채널의 수집 영상 잡 중 대기(QUEUED)인 것만 CANCELLED로 바꾸고 바꾼 수를 돌려준다(RUNNING·종료 상태는 그대로).
   * QUEUED는 lease가 없다(jobs_cancelled_lease_check). 조건부 UPDATE라 그사이 claim된 잡은 RUNNING이라 빠진다.
   * 이미 발행된 큐 잡은 워커 claim에서 409 superseded로 ACK된다
   */
  async cancelQueuedJobs(videoIds: readonly string[], at: Date): Promise<number> {
    if (videoIds.length === 0) return 0
    const cancelled = await dbWrite(getTableName(jobs), '대기 잡 취소', () =>
      this.#db
        .update(jobs)
        .set({ state: 'CANCELLED', updatedAt: at })
        .where(and(inArray(jobs.videoId, videoIds), eq(jobs.state, 'QUEUED')))
        .returning({ jobKey: jobs.jobKey }),
    )
    return cancelled.length
  }
}

/** 그 영상들의 CANCELLED 잡(전사·요약)을 새 세대 QUEUED로 되돌리고 outbox를 쓴다. 되돌린 잡이 있는 영상 ID */
async function requeueCancelledJobs(
  tx: Transaction,
  videoIds: readonly string[],
  at: Date,
): Promise<Set<string>> {
  const requeued = await tx
    .update(jobs)
    .set(requeuedJobValues(at))
    .where(and(inArray(jobs.videoId, videoIds), eq(jobs.state, 'CANCELLED')))
    .returning({ jobKey: jobs.jobKey, generation: jobs.generation, videoId: jobs.videoId })
  if (requeued.length > 0) {
    await tx.insert(dispatchOutbox).values(requeued.map(toDispatchRow))
  }
  return new Set(requeued.map(readVideoId))
}

/** 전사 잡이 이미 있는 영상 ID(모델 무관) */
async function findTranscribedVideos(
  tx: Transaction,
  videoIds: readonly string[],
): Promise<Set<string>> {
  const rows = await tx
    .selectDistinct({ videoId: jobs.videoId })
    .from(jobs)
    .where(and(eq(jobs.kind, 'transcribe'), inArray(jobs.videoId, videoIds)))
  return new Set(rows.map(readVideoId))
}

/** 전사 잡이 이미 있는 영상: 이번에 취소된 잡을 되돌렸으면 requeued, 아니면 skipped */
function classifyExistingVideo(
  requeuedVideos: ReadonlySet<string>,
  videoId: string,
): 'requeued' | 'skipped' {
  return requeuedVideos.has(videoId) ? 'requeued' : 'skipped'
}

/** 새 전사 잡과 outbox 1행을 쓴다. 같은 키가 그사이 생겼으면(동시 제출) skipped */
async function insertTranscribeJob(
  tx: Transaction,
  params: TranscribeJobParams,
): Promise<'created' | 'skipped'> {
  const [inserted] = await tx
    .insert(jobs)
    .values({
      jobKey: transcribeJobKey(params),
      kind: 'transcribe',
      videoId: params.videoId,
      params,
    })
    .onConflictDoNothing({ target: jobs.jobKey })
    .returning({ jobKey: jobs.jobKey, generation: jobs.generation })
  if (!inserted) return 'skipped'
  await tx.insert(dispatchOutbox).values(inserted)
  return 'created'
}

function toDispatchRow(row: DispatchPayload): DispatchPayload {
  return { jobKey: row.jobKey, generation: row.generation }
}

function readVideoId(row: { videoId: string }): string {
  return row.videoId
}
