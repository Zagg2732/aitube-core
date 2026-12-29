// search 스키마 저장소: 원천 리비전과 색인 기록의 대조, 영상 하나의 색인 교체(한 트랜잭션), 글자 검색 낱말 백필.
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, eq, getTableName, gt, isNull, ne, or, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import type { SearchSourceRevisions } from '../../pipeline/pipeline.service.js'
import { chunks, chunkTerms, videoIndex } from '../schema/search.schema.js'
import { toChunkTermsValue } from './search-terms.mapper.js'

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

/** 백필 한 번에 낱말을 다시 쓴 청크 */
export interface ChunkTermsBatch {
  lastChunkId: number
  written: number
}

/** 낱말을 만들 저장된 청크 */
interface StoredChunkText {
  id: number
  videoId: string
  text: string
}

/** 한 INSERT 문의 청크 행 수(행마다 384차원 벡터 문자열이 실려 문장이 커지지 않게) */
const CHUNK_INSERT_BATCH_SIZE = 100
/** 낱말을 다시 쓸 때 채우는 열(청크 id가 같으면 덮어쓴다) */
const CHUNK_TERMS_UPSERT_SET = {
  videoId: sql`excluded.video_id`,
  terms: sql`excluded.terms`,
}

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

  /**
   * 영상의 청크와 글자 검색 낱말을 한 트랜잭션에서 통째로 바꾼다(지우기 → 색인 기록 갱신 → 넣기, 옛 낱말은 청크 삭제에 딸려 지워진다).
   * 실패하면 이전 색인이 그대로 남는다
   */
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
          const inserted = await transaction
            .insert(chunks)
            .values(rows.slice(offset, offset + CHUNK_INSERT_BATCH_SIZE))
            .returning({ id: chunks.id, videoId: chunks.videoId, text: chunks.text })
          await transaction.insert(chunkTerms).values(toChunkTermsRows(inserted))
        }
      }),
    )
  }

  /**
   * 청크 id가 afterChunkId보다 큰 청크 최대 limit개의 글자 검색 낱말을 저장된 글로 다시 쓴다(있으면 덮어써 몇 번이든 같다).
   * 읽은 청크를 KEY SHARE로 잠가 그사이 재색인이 지운 청크에 쓰지 않는다. 남은 청크가 없으면 null
   */
  async rewriteChunkTermsAfter(
    afterChunkId: number,
    limit: number,
  ): Promise<ChunkTermsBatch | null> {
    return dbWrite(getTableName(chunkTerms), '글자 검색 낱말 백필', () =>
      this.#db.transaction(async (transaction) => {
        const batch = await transaction
          .select({ id: chunks.id, videoId: chunks.videoId, text: chunks.text })
          .from(chunks)
          .where(gt(chunks.id, afterChunkId))
          .orderBy(asc(chunks.id))
          .limit(limit)
          .for('key share')
        if (batch.length === 0) return null
        await transaction
          .insert(chunkTerms)
          .values(toChunkTermsRows(batch))
          .onConflictDoUpdate({ target: chunkTerms.chunkId, set: CHUNK_TERMS_UPSERT_SET })
        return { lastChunkId: batch[batch.length - 1].id, written: batch.length }
      }),
    )
  }
}

function toChunkTermsRows(stored: readonly StoredChunkText[]): (typeof chunkTerms.$inferInsert)[] {
  return stored.map(({ id, videoId, text }) => ({
    chunkId: id,
    videoId,
    terms: toChunkTermsValue(text),
  }))
}
