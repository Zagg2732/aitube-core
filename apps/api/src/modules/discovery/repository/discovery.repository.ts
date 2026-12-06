// 발굴 가공 데이터(discovery.channel_candidates·channel_videos) Postgres 리포지토리.
import type { Decision, RecentVideo } from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import { and, count, eq, getTableName, isNotNull, lte, ne, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite, pgErrorCode } from '../../../common/database/db-write.js'
import type { ChannelInput } from '../domain/channel-filter.js'
import { channelCandidates, channelVideos } from '../schema/discovery.schema.js'
import {
  type ChannelRow,
  type EvaluatedChannel,
  toChannelInput,
  toChannelValues,
  toVideoValues,
  type VideoRow,
} from './discovery-row.mapper.js'

const RECENT_VIDEO_LIMIT = 10

// 행·판정 타입은 매퍼에 두고, 기존 import 경로를 위해 여기서 다시 내보낸다
export type { ChannelRow, EvaluatedChannel, VideoRow } from './discovery-row.mapper.js'

export interface DiscoveryPreviewData {
  /** 전체 채널. REJECT 채널의 recentVideos는 조회하지 않아 항상 빈 배열 */
  channels: (ChannelRow & { recentVideos: VideoRow[] })[]
  summary: { total: number; pass: number; review: number; reject: number }
}

/** 재평가 대상 1건: 필터 입력 + 현재 판정 + 읽은 시점의 버전(last_fetched_at) */
export interface StoredChannelInput {
  input: ChannelInput
  decision: Decision
  lastFetchedAt: Date
}

@Injectable()
export class DiscoveryRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 사전 점검: 접속과 discovery 마이그레이션 적용 여부를 확인한다(행은 읽지 않음).
   * 수집 명령이 YouTube 쿼터를 쓰기 전에 호출한다. 실패하면 오류 코드만 담은 메시지로 던진다(SQL·접속 정보 없음).
   */
  async checkReady(): Promise<void> {
    try {
      await this.#db.execute(sql`select 1 from ${channelCandidates} limit 0`)
    } catch (error) {
      throw new Error(
        `Postgres 사전 점검 실패(코드 ${pgErrorCode(error)}): DATABASE_URL 접속과 npm run db:migrate 적용 여부를 확인하세요.`,
      )
    }
  }

  /**
   * channels.list 결과의 판정을 한 트랜잭션으로 upsert한다(키 channel_id).
   * 입력값·판정은 덮어쓰고 last_fetched_at = fetchedAt(그 응답의 Mongo 원본 fetchedAt), first_seen_at은 유지한다.
   * 이미 더 최근 응답으로 저장된 행(last_fetched_at > fetchedAt)은 덮지 않는다. 반환값은 실제로 쓴 행 수.
   */
  upsertChannels(channels: readonly EvaluatedChannel[], fetchedAt: Date): Promise<number> {
    return dbWrite(getTableName(channelCandidates), 'upsert', async () => {
      let written = 0
      await this.#db.transaction(async (tx) => {
        for (const channel of channels) {
          const { channelId, ...values } = toChannelValues(channel)
          const changes = { ...values, lastFetchedAt: fetchedAt, updatedAt: sql`now()` }
          const rows = await tx
            .insert(channelCandidates)
            .values({ channelId, ...changes })
            .onConflictDoUpdate({
              target: channelCandidates.channelId,
              set: changes,
              setWhere: lte(channelCandidates.lastFetchedAt, fetchedAt),
            })
            .returning({ channelId: channelCandidates.channelId })
          written += rows.length
        }
      })
      return written
    })
  }

  /**
   * playlistItems 결과를 upsert한다(키 video_id). 제목·설명·썸네일·게시일과
   * last_fetched_at = fetchedAt(그 응답의 Mongo 원본 fetchedAt)을 덮어쓴다. 더 최근 응답으로 저장된 행은 덮지 않고,
   * 최근 10편에서 밀려난 행은 지우지 않는다. 반환값은 실제로 쓴 행 수.
   */
  upsertVideos(
    channelId: string,
    videos: readonly RecentVideo[],
    fetchedAt: Date,
  ): Promise<number> {
    return dbWrite(getTableName(channelVideos), 'upsert', async () => {
      let written = 0
      await this.#db.transaction(async (tx) => {
        for (const video of videos) {
          const changes = { ...toVideoValues(video), lastFetchedAt: fetchedAt }
          const rows = await tx
            .insert(channelVideos)
            .values({ videoId: video.videoId, channelId, ...changes })
            .onConflictDoUpdate({
              target: channelVideos.videoId,
              set: changes,
              setWhere: lte(channelVideos.lastFetchedAt, fetchedAt),
            })
            .returning({ videoId: channelVideos.videoId })
          written += rows.length
        }
      })
      return written
    })
  }

  /** 최근 업로드를 수집할 채널: REJECT가 아니고 업로드 재생목록이 있는 채널 */
  async listUploadTargets(): Promise<{ channelId: string; playlistId: string }[]> {
    const rows = await this.#db
      .select({
        channelId: channelCandidates.channelId,
        playlistId: channelCandidates.uploadsPlaylistId,
      })
      .from(channelCandidates)
      .where(
        and(
          ne(channelCandidates.decision, 'reject'),
          isNotNull(channelCandidates.uploadsPlaylistId),
        ),
      )
      .orderBy(channelCandidates.channelId)
    return rows.flatMap(({ channelId, playlistId }) =>
      playlistId ? [{ channelId, playlistId }] : [],
    )
  }

  /**
   * 프리뷰: 전체 채널(먼저 발견한 순 역순) + 채널별 최신 10편 + decision별 집계.
   * 세 조회는 READ ONLY + REPEATABLE READ 트랜잭션 하나에서 같은 스냅샷으로 읽는다(중간 커밋이 섞이지 않음).
   * 최신 10편은 LATERAL + LIMIT로 채널마다 (channel_id, published_at desc nulls last) 인덱스를 탄다.
   */
  loadPreview(): Promise<DiscoveryPreviewData> {
    return this.#db.transaction(
      async (tx) => {
        const channels = await tx
          .select()
          .from(channelCandidates)
          .orderBy(sql`${channelCandidates.firstSeenAt} desc`, channelCandidates.channelId)

        const recent = tx
          .select()
          .from(channelVideos)
          .where(eq(channelVideos.channelId, channelCandidates.channelId))
          .orderBy(sql`${channelVideos.publishedAt} desc nulls last`, channelVideos.videoId)
          .limit(RECENT_VIDEO_LIMIT)
          .as('recent')
        const videos = await tx
          .select({
            videoId: recent.videoId,
            channelId: recent.channelId,
            title: recent.title,
            description: recent.description,
            publishedAt: recent.publishedAt,
            thumbnailUrl: recent.thumbnailUrl,
            lastFetchedAt: recent.lastFetchedAt,
          })
          .from(channelCandidates)
          .innerJoinLateral(recent, sql`true`)
          .where(ne(channelCandidates.decision, 'reject'))
          .orderBy(sql`${recent.publishedAt} desc nulls last`, recent.videoId)

        const byChannel = new Map<string, VideoRow[]>()
        for (const video of videos) {
          byChannel.set(video.channelId, [...(byChannel.get(video.channelId) ?? []), video])
        }

        const counts = await tx
          .select({ decision: channelCandidates.decision, count: count() })
          .from(channelCandidates)
          .groupBy(channelCandidates.decision)
        const summary = { total: 0, pass: 0, review: 0, reject: 0 }
        for (const row of counts) {
          summary[row.decision] = row.count
          summary.total += row.count
        }

        return {
          channels: channels.map((channel) => ({
            ...channel,
            recentVideos: byChannel.get(channel.channelId) ?? [],
          })),
          summary,
        }
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }

  /** 재평가용: 저장된 입력값을 필터 입력(ChannelInput) 모양으로 되돌려 현재 판정·버전과 함께 돌려준다. */
  async listForReevaluation(): Promise<StoredChannelInput[]> {
    const rows = await this.#db
      .select()
      .from(channelCandidates)
      .orderBy(channelCandidates.channelId)
    return rows.map((row) => ({
      input: toChannelInput(row),
      decision: row.decision,
      lastFetchedAt: row.lastFetchedAt,
    }))
  }

  /**
   * 재평가 결과로 판정만 갱신한다. 입력값과 last_fetched_at은 건드리지 않는다.
   * 읽은 뒤 수집이 끼어들어 last_fetched_at이 바뀐 채널은 예전 입력의 판정이므로 건너뛴다.
   * 실제로 갱신한 channel_id 목록과 건너뛴 수를 돌려준다.
   * (updated_at은 DB now()라 마이크로초까지 있어 JS Date로 비교할 수 없다. last_fetched_at은 JS Date에서 온 값)
   */
  updateEvaluations(
    items: readonly { channel: EvaluatedChannel; lastFetchedAt: Date }[],
  ): Promise<{ updatedIds: string[]; skipped: number }> {
    return dbWrite(getTableName(channelCandidates), '판정 갱신', async () => {
      const updatedIds: string[] = []
      await this.#db.transaction(async (tx) => {
        for (const { channel, lastFetchedAt } of items) {
          const rows = await tx
            .update(channelCandidates)
            .set({
              decision: channel.decision,
              reasons: channel.reasons,
              signals: channel.signals,
              ruleVersion: channel.ruleVersion,
              evaluatedAt: channel.evaluatedAt,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(channelCandidates.channelId, channel.channelId),
                eq(channelCandidates.lastFetchedAt, lastFetchedAt),
              ),
            )
            .returning({ channelId: channelCandidates.channelId })
          updatedIds.push(...rows.map((row) => row.channelId))
        }
      })
      return { updatedIds, skipped: items.length - updatedIds.length }
    })
  }
}
