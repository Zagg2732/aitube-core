// search 스키마 저장소: 원천 리비전과 색인 기록의 대조, 영상 하나의 색인 교체(한 트랜잭션).
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, eq, getTableName, gt, isNull, ne, or, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import type { SearchSourceRevisions } from '../../pipeline/pipeline.service.js'
import { chunks, videoIndex } from '../schema/search.schema.js'

/** 영상 하나의 색인 기록(원천 리비전·모델) */
export interface VideoIndexEntry {
  videoId: string
  transcriptRevisionId: number | null
  summaryRevisionId: number
  modelId: string
  indexedAt: Date
}

/** 저장할 청크 한 개 */
export interface IndexedChunk {
  kind: 'transcript' | 'meta'
  chunkIndex: number
  startMs: number | null
  endMs: number | null
  text: string
  tokenCount: number
  embedding: number[]
}

/** 한 INSERT 문의 청크 행 수(행마다 384차원 벡터 문자열이 실려 문장이 커지지 않게) */
const CHUNK_INSERT_BATCH_SIZE = 100

@Injectable()
export class SearchIndexRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /** 색인 기록이 없거나 원천 리비전·모델이 다른 영상(video_id 순, afterVideoId 뒤에서 최대 limit개, null이면 처음부터) */
  async listStaleVideoIds(
    sources: SearchSourceRevisions,
    modelId: string,
    afterVideoId: string | null,
    limit: number,
  ): Promise<string[]> {
    const rows = await dbWrite(getTableName(videoIndex), '색인 대조', () =>
      this.#db
        .select({ videoId: sources.videoId })
        .from(sources)
        .leftJoin(videoIndex, eq(videoIndex.videoId, sources.videoId))
        .where(
          and(
            afterVideoId === null ? undefined : gt(sources.videoId, afterVideoId),
            or(
              isNull(videoIndex.videoId),
              sql`${videoIndex.transcriptRevisionId} IS DISTINCT FROM ${sources.transcriptRevisionId}`,
              ne(videoIndex.summaryRevisionId, sources.summaryRevisionId),
              ne(videoIndex.modelId, modelId),
            ),
          ),
        )
        .orderBy(asc(sources.videoId))
        .limit(limit),
    )
    return rows.map(({ videoId }) => videoId)
  }

  /** 원천이 있는 모든 영상(강제 재색인용, video_id 순) */
  async listSourceVideoIds(sources: SearchSourceRevisions): Promise<string[]> {
    const rows = await dbWrite(getTableName(videoIndex), '원천 영상 조회', () =>
      this.#db.select({ videoId: sources.videoId }).from(sources).orderBy(asc(sources.videoId)),
    )
    return rows.map(({ videoId }) => videoId)
  }

  /** 영상의 청크를 한 트랜잭션에서 통째로 바꾼다(지우기 → 색인 기록 갱신 → 넣기). 실패하면 이전 색인이 그대로 남는다 */
  async replaceVideoIndex(entry: VideoIndexEntry, indexed: readonly IndexedChunk[]): Promise<void> {
    const record = { ...entry, chunkCount: indexed.length }
    const rows = indexed.map((chunk) => ({
      ...chunk,
      videoId: entry.videoId,
      modelId: entry.modelId,
    }))
    await dbWrite(getTableName(chunks), '색인 교체', () =>
      this.#db.transaction(async (transaction) => {
        await transaction.delete(chunks).where(eq(chunks.videoId, entry.videoId))
        await transaction
          .insert(videoIndex)
          .values(record)
          .onConflictDoUpdate({ target: videoIndex.videoId, set: record })
        for (let offset = 0; offset < rows.length; offset += CHUNK_INSERT_BATCH_SIZE) {
          await transaction
            .insert(chunks)
            .values(rows.slice(offset, offset + CHUNK_INSERT_BATCH_SIZE))
        }
      }),
    )
  }
}
