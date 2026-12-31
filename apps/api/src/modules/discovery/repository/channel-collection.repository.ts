// 채널 수집 실행(discovery.channel_collections)·승인 예약(discovery.collection_schedules)·수집 영상(discovery.collected_videos)·
// 정기 수집 회차(discovery.periodic_collection_rounds)
// Postgres 리포지토리. 예약 생성·건너뜀과 승인 취소 표시는 판정 저장 트랜잭션(discovery.repository.ts addHumanLabel)이 쓴다.
import type { ChannelCollectionFailureCode, ChannelCollectionReason } from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableName,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  sql,
  sum,
} from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import type {
  PeriodicRoundState,
  PeriodicRoundStopReason,
  SelectedVideo,
} from '../domain/channel-collection.js'
import {
  channelCandidates,
  channelCollections,
  collectedVideos,
  collectionSchedules,
  humanLabels,
  periodicCollectionRounds,
} from '../schema/discovery.schema.js'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** 시작한 수집: 실행 ID·채널·업로드 재생목록(없으면 null) */
export interface StartedCollection {
  id: number
  channelId: string
  playlistId: string | null
}

/** 수집을 시작하지 않은 이유: 후보에 없는 채널, 최신 판정이 승인이 아님, 같은 채널 수집이 이미 진행 중 */
export type CollectionStartRejection = 'channel_missing' | 'not_approved' | 'busy'

export type CollectionStart =
  | { started: StartedCollection }
  | { rejected: CollectionStartRejection }

/** 실행 시각이 되어 집은 승인 예약 */
export interface FiredSchedule {
  id: number
  channelId: string
}

/** 끝난 수집의 기록 값 */
export interface CollectionSuccess {
  videoCount: number
  /** 전사 잡이 새로 생긴 영상 수 */
  newVideoCount: number
  quotaUnits: number
  retryCount: number
}

/** 기록된 정기 수집 회차 한 행과 그 회차 완료 수집의 새 영상 수 합(기록 전 수집이 섞이면 null, 완료 수집이 없으면 0) */
export interface PeriodicRoundRecord {
  slotAt: Date
  state: PeriodicRoundState
  claimedAt: Date | null
  stopReason: PeriodicRoundStopReason | null
  newVideoCount: number | null
}

/** 끝난 정기 수집 회차의 기록 값 */
export interface PeriodicRoundResult {
  stopReason: PeriodicRoundStopReason
  collectedChannelCount: number
  failedChannelCount: number
  skippedChannelCount: number
  createdJobCount: number
  requeuedJobCount: number
  quotaUnits: number
}

/** 승인 취소 표시가 있고 아직 처리하지 않은 수집. 그사이 재승인됐으면 isApprovedAgain */
export interface RevokedCollection {
  id: number
  channelId: string
  /** 읽은 취소 표시 시각(처리 기록 때 그사이 다시 표시됐는지 대조한다) */
  revokedAt: Date
  isApprovedAgain: boolean
}

@Injectable()
export class ChannelCollectionRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 채널 수집을 시작한다(running 행). 후보 행을 FOR UPDATE로 잠가 같은 채널의 시작과 판정 저장을 줄 세운 뒤,
   * staleBefore 전에 시작해 끝나지 않은 그 채널의 수집을 interrupted 실패로 끝내고, 최신 판정이 승인이고 진행 중 수집이
   * 없을 때만 넣는다. 채널당 running 하나는 부분 UNIQUE(channel_collections_running_idx)도 지킨다.
   */
  startCollection(
    channelId: string,
    reason: ChannelCollectionReason,
    roundId: number | null,
    now: Date,
    staleBefore: Date,
  ): Promise<CollectionStart> {
    return dbWrite(getTableName(channelCollections), '수집 시작', () =>
      this.#db.transaction(async (tx) => {
        const [candidate] = await tx
          .select({ playlistId: channelCandidates.uploadsPlaylistId })
          .from(channelCandidates)
          .where(eq(channelCandidates.channelId, channelId))
          .for('update')
        if (!candidate) return { rejected: 'channel_missing' } as const
        await failStaleRunning(tx, staleBefore, now, channelId)

        const [latest] = await tx
          .select({ id: humanLabels.id, status: humanLabels.status })
          .from(humanLabels)
          .where(eq(humanLabels.channelId, channelId))
          .orderBy(desc(humanLabels.createdAt), desc(humanLabels.id))
          .limit(1)
        if (latest?.status !== 'approved') return { rejected: 'not_approved' } as const
        const [running] = await tx
          .select({ id: channelCollections.id })
          .from(channelCollections)
          .where(
            and(
              eq(channelCollections.channelId, channelId),
              eq(channelCollections.state, 'running'),
            ),
          )
        if (running) return { rejected: 'busy' } as const

        const [inserted] = await tx
          .insert(channelCollections)
          .values({ channelId, reason, roundId, approvalLabelId: latest.id, startedAt: now })
          .returning({ id: channelCollections.id })
        return { started: { id: inserted.id, channelId, playlistId: candidate.playlistId } }
      }),
    )
  }

  /** 고른 영상을 저장한다(키 video_id). 다시 수집한 영상은 표시 값·길이·수집 시점 통계와 collection_id를 덮는다 */
  saveCollectedVideos(
    collection: StartedCollection,
    videos: readonly SelectedVideo[],
    collectedAt: Date,
  ): Promise<void> {
    return dbWrite(getTableName(collectedVideos), '저장', () =>
      this.#db.transaction(async (tx) => {
        for (const video of videos) {
          const changes = {
            collectionId: collection.id,
            title: video.title,
            description: video.description,
            publishedAt: video.publishedAt,
            thumbnailUrl: video.thumbnailUrl,
            durationSeconds: video.durationSeconds,
            collectedAt,
            viewCount: video.stats.viewCount,
            likeCount: video.stats.likeCount,
            commentCount: video.stats.commentCount,
            statsFetchedAt: video.stats.fetchedAt,
          }
          await tx
            .insert(collectedVideos)
            .values({ videoId: video.videoId, channelId: collection.channelId, ...changes })
            .onConflictDoUpdate({ target: collectedVideos.videoId, set: changes })
        }
      }),
    )
  }

  /** 수집을 collected로 끝낸다. 그사이 interrupted로 끝났으면(오래 걸림) 쓰지 않는다 */
  completeCollection(id: number, success: CollectionSuccess, at: Date): Promise<void> {
    return dbWrite(getTableName(channelCollections), '완료 기록', async () => {
      await this.#db
        .update(channelCollections)
        .set({ state: 'collected', finishedAt: at, ...success })
        .where(and(eq(channelCollections.id, id), eq(channelCollections.state, 'running')))
    })
  }

  /** 수집을 failed로 끝내고 코드만 남긴다 */
  failCollection(
    id: number,
    code: ChannelCollectionFailureCode,
    retryCount: number,
    at: Date,
  ): Promise<void> {
    return dbWrite(getTableName(channelCollections), '실패 기록', async () => {
      await this.#db
        .update(channelCollections)
        .set({ state: 'failed', finishedAt: at, failureCode: code, retryCount })
        .where(and(eq(channelCollections.id, id), eq(channelCollections.state, 'running')))
    })
  }

  /** staleBefore 전에 시작해 끝나지 않은 모든 수집을 interrupted 실패로 끝낸다(프로세스가 수집 중에 끝남). 끝낸 수 */
  failStaleCollections(staleBefore: Date, at: Date): Promise<number> {
    return dbWrite(getTableName(channelCollections), '중단 기록', () =>
      this.#db.transaction((tx) => failStaleRunning(tx, staleBefore, at, null)),
    )
  }

  /**
   * 실행 시각이 지난 승인 예약 하나를 집어 fired로 바꾼다. `FOR UPDATE SKIP LOCKED`로 다른 실행기가 집는 중인 행은
   * 건너뛰고, 같은 트랜잭션에서 상태를 바꿔 한 예약은 한 번만 집힌다. 없으면 null
   */
  fireDueSchedule(now: Date): Promise<FiredSchedule | null> {
    return dbWrite(getTableName(collectionSchedules), '예약 집기', () =>
      this.#db.transaction(async (tx) => {
        const [due] = await tx
          .select({ id: collectionSchedules.id, channelId: collectionSchedules.channelId })
          .from(collectionSchedules)
          .where(
            and(eq(collectionSchedules.state, 'scheduled'), lte(collectionSchedules.runAt, now)),
          )
          .orderBy(asc(collectionSchedules.runAt), asc(collectionSchedules.id))
          .limit(1)
          .for('update', { skipLocked: true })
        if (!due) return null
        await tx
          .update(collectionSchedules)
          .set({ state: 'fired', finishedAt: now })
          .where(eq(collectionSchedules.id, due.id))
        return due
      }),
    )
  }

  /** 기록된 정기 수집 회차(missed 포함) 중 가장 늦은 예정 시각. 행이 없으면 null */
  findLatestPeriodicRoundSlot(): Promise<Date | null> {
    return dbWrite(
      getTableName(periodicCollectionRounds),
      '정기 수집 마지막 회차 조회',
      async () => {
        const [latest] = await this.#db
          .select({ slotAt: periodicCollectionRounds.slotAt })
          .from(periodicCollectionRounds)
          .orderBy(desc(periodicCollectionRounds.slotAt))
          .limit(1)
        return latest?.slotAt ?? null
      },
    )
  }

  /** 예정 시각이 [start, end)인 정기 수집 회차(이른 것부터)와 회차별 완료 수집의 새 영상 수 합 */
  listPeriodicRounds(start: Date, end: Date): Promise<PeriodicRoundRecord[]> {
    return dbWrite(getTableName(periodicCollectionRounds), '정기 수집 회차 조회', async () => {
      const rows = await this.#db
        .select({
          slotAt: periodicCollectionRounds.slotAt,
          state: periodicCollectionRounds.state,
          claimedAt: periodicCollectionRounds.claimedAt,
          stopReason: periodicCollectionRounds.stopReason,
          collected: count(channelCollections.id),
          recorded: count(channelCollections.newVideoCount),
          total: sum(channelCollections.newVideoCount),
        })
        .from(periodicCollectionRounds)
        .leftJoin(
          channelCollections,
          and(
            eq(channelCollections.roundId, periodicCollectionRounds.id),
            eq(channelCollections.state, 'collected'),
          ),
        )
        .where(
          and(
            gte(periodicCollectionRounds.slotAt, start),
            lt(periodicCollectionRounds.slotAt, end),
          ),
        )
        .groupBy(periodicCollectionRounds.id)
        .orderBy(asc(periodicCollectionRounds.slotAt))
      return rows.map(({ collected, recorded, total, ...round }) => ({
        ...round,
        newVideoCount: sumRecordedNewVideos(collected, recorded, total),
      }))
    })
  }

  /** finished_at이 [start, end)인 완료 수집(정기·승인 예약·수동)의 새 영상 수 합. 기록 전 수집이 섞이면 null, 없으면 0 */
  sumCollectedNewVideos(start: Date, end: Date): Promise<number | null> {
    return dbWrite(getTableName(channelCollections), '구간 새 영상 수 조회', async () => {
      const [row] = await this.#db
        .select({
          collected: count(),
          recorded: count(channelCollections.newVideoCount),
          total: sum(channelCollections.newVideoCount),
        })
        .from(channelCollections)
        .where(
          and(
            eq(channelCollections.state, 'collected'),
            gte(channelCollections.finishedAt, start),
            lt(channelCollections.finishedAt, end),
          ),
        )
      return sumRecordedNewVideos(row.collected, row.recorded, row.total)
    })
  }

  /**
   * 정기 수집 회차를 맡는다: slot 행을 claimed로 넣고 그 ID, 이미 행이 있으면(맡았거나 지나간 회차) null.
   * slot_at UNIQUE라 동시에 부른 프로세스 중 하나만 넣는다. 같은 트랜잭션에서 missedSlots를 missed로 넣는다
   * (그사이 다른 프로세스가 넣은 예정 시각은 건너뛴다). 맡지 못하면 아무것도 넣지 않는다
   */
  claimPeriodicRound(
    slot: Date,
    missedSlots: readonly Date[],
    plannedChannelCount: number,
    claimedAt: Date,
  ): Promise<number | null> {
    const missedRows = missedSlots.map((slotAt) => ({ slotAt, state: 'missed' as const }))
    return dbWrite(getTableName(periodicCollectionRounds), '정기 수집 회차 맡기', () =>
      this.#db.transaction(async (tx) => {
        const [claimed] = await tx
          .insert(periodicCollectionRounds)
          .values({ slotAt: slot, state: 'claimed', claimedAt, plannedChannelCount })
          .onConflictDoNothing({ target: periodicCollectionRounds.slotAt })
          .returning({ id: periodicCollectionRounds.id })
        if (!claimed) return null
        if (missedRows.length > 0) {
          await tx
            .insert(periodicCollectionRounds)
            .values(missedRows)
            .onConflictDoNothing({ target: periodicCollectionRounds.slotAt })
        }
        return claimed.id
      }),
    )
  }

  /** 맡은 정기 수집 회차를 결과 수·종료 사유와 함께 finished로 끝낸다 */
  finishPeriodicRound(
    roundId: number,
    result: PeriodicRoundResult,
    finishedAt: Date,
  ): Promise<void> {
    return dbWrite(getTableName(periodicCollectionRounds), '정기 수집 회차 기록', async () => {
      await this.#db
        .update(periodicCollectionRounds)
        .set({ ...result, state: 'finished', finishedAt })
        .where(
          and(
            eq(periodicCollectionRounds.id, roundId),
            eq(periodicCollectionRounds.state, 'claimed'),
          ),
        )
    })
  }

  /** 집은 예약의 결과: 시작한 수집을 잇고, 시작하지 않았으면(null) skipped로 바꾼다 */
  recordScheduleOutcome(scheduleId: number, collectionId: number | null): Promise<void> {
    const outcome = collectionId === null ? { state: 'skipped' as const } : { collectionId }
    return dbWrite(getTableName(collectionSchedules), '예약 결과 기록', async () => {
      await this.#db
        .update(collectionSchedules)
        .set(outcome)
        .where(and(eq(collectionSchedules.id, scheduleId), eq(collectionSchedules.state, 'fired')))
    })
  }

  /**
   * 승인 취소 표시가 있고 아직 처리하지 않은 수집. 수집 중(running)인 것은 잡을 다 만든 뒤에 처리하도록 끝날 때까지 뺀다.
   * 채널의 최신 판정이 다시 승인이면 isApprovedAgain(대기 잡을 취소하지 않는다)
   */
  listRevokedCollections(): Promise<RevokedCollection[]> {
    return dbWrite(getTableName(channelCollections), '취소 대상 조회', async () => {
      const latest = this.#db
        .selectDistinctOn([humanLabels.channelId], {
          channelId: humanLabels.channelId,
          status: humanLabels.status,
        })
        .from(humanLabels)
        .orderBy(humanLabels.channelId, desc(humanLabels.createdAt), desc(humanLabels.id))
        .as('latest')
      const rows = await this.#db
        .select({
          id: channelCollections.id,
          channelId: channelCollections.channelId,
          // WHERE가 NULL이 아님을 보장한다
          revokedAt: sql<Date>`${channelCollections.revokedAt}`.mapWith(
            channelCollections.revokedAt,
          ),
          status: latest.status,
        })
        .from(channelCollections)
        .innerJoin(latest, eq(latest.channelId, channelCollections.channelId))
        .where(
          and(
            isNotNull(channelCollections.revokedAt),
            isNull(channelCollections.revocationHandledAt),
            ne(channelCollections.state, 'running'),
          ),
        )
        .orderBy(asc(channelCollections.id))
      return rows.map(({ status, ...row }) => ({ ...row, isApprovedAgain: status === 'approved' }))
    })
  }

  /**
   * 승인 취소 처리(대기 잡 취소, 또는 재승인이라 취소 안 함)를 마쳤음을 기록한다. 읽은 뒤 다시 표시됐으면(재거절)
   * 쓰지 않아 다음 주기에 다시 처리된다
   */
  markRevocationHandled(collection: RevokedCollection, at: Date): Promise<void> {
    return dbWrite(getTableName(channelCollections), '취소 처리 기록', async () => {
      await this.#db
        .update(channelCollections)
        .set({ revocationHandledAt: at })
        .where(
          and(
            eq(channelCollections.id, collection.id),
            eq(channelCollections.revokedAt, collection.revokedAt),
          ),
        )
    })
  }

  /** 채널에서 수집한 영상 ID(모든 수집) */
  async listCollectedVideoIds(channelId: string): Promise<string[]> {
    const rows = await dbWrite(getTableName(collectedVideos), '영상 조회', () =>
      this.#db
        .select({ videoId: collectedVideos.videoId })
        .from(collectedVideos)
        .where(eq(collectedVideos.channelId, channelId))
        .orderBy(asc(collectedVideos.videoId)),
    )
    return rows.map((row) => row.videoId)
  }
}

/** staleBefore 전에 시작해 끝나지 않은 수집(channelId가 있으면 그 채널만)을 interrupted 실패로 끝낸다. 끝낸 수 */
async function failStaleRunning(
  tx: Transaction,
  staleBefore: Date,
  at: Date,
  channelId: string | null,
): Promise<number> {
  const isStale = and(
    eq(channelCollections.state, 'running'),
    lte(channelCollections.startedAt, staleBefore),
  )
  const rows = await tx
    .update(channelCollections)
    .set({ state: 'failed', finishedAt: at, failureCode: 'interrupted' })
    .where(channelId === null ? isStale : and(isStale, eq(channelCollections.channelId, channelId)))
    .returning({ id: channelCollections.id })
  return rows.length
}

/** 완료 수집 중 새 영상 수가 없는 행(열 추가 전 수집)이 있으면 null(기록 전), 아니면 합(완료 수집이 없으면 0) */
function sumRecordedNewVideos(
  collected: number,
  recorded: number,
  total: string | null,
): number | null {
  if (recorded < collected) return null
  return total === null ? 0 : Number(total)
}
