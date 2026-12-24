// 검색 후보 조회: 정확 cosine(HNSW 없음)과 pg_trgm word_similarity Top-N. 공개 영상 조건을 같은 SQL에 걸어 Top-N 전에 거른다.
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, cosineDistance, eq, getTableName, inArray, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { CatalogPublicVideoService } from '../../catalog/catalog.service.js'
import {
  KEYWORD_MIN_SIMILARITY,
  SEARCH_CANDIDATE_LIMIT,
  type SearchCandidate,
  VECTOR_MIN_SIMILARITY,
} from '../domain/search-result.js'
import { chunks } from '../schema/search.schema.js'

const candidateFields = {
  chunkId: chunks.id,
  videoId: chunks.videoId,
  kind: chunks.kind,
  chunkIndex: chunks.chunkIndex,
  startMs: chunks.startMs,
  text: chunks.text,
}

@Injectable()
export class SearchRepository {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly publicVideos: CatalogPublicVideoService,
  ) {}

  /**
   * 질의 벡터와 cosine 유사도가 VECTOR_MIN_SIMILARITY 이상인 공개 영상 청크(가까운 순). 질의와 같은 모델로 만든 청크만 비교한다
   * (모델 교체 뒤 재색인이 끝나기 전의 옛 청크는 벡터 공간이 달라 글자 검색으로만 나온다)
   */
  async findVectorCandidates(embedding: number[], modelId: string): Promise<SearchCandidate[]> {
    const distance = cosineDistance(chunks.embedding, embedding)
    return dbWrite(getTableName(chunks), '검색 벡터 후보 조회', () =>
      this.db
        .select(candidateFields)
        .from(chunks)
        .where(
          and(
            eq(chunks.modelId, modelId),
            inArray(chunks.videoId, this.publicVideos.buildPublicVideoIds()),
            sql`${distance} <= ${1 - VECTOR_MIN_SIMILARITY}`,
          ),
        )
        .orderBy(distance, asc(chunks.id))
        .limit(SEARCH_CANDIDATE_LIMIT),
    )
  }

  /**
   * 질의와 pg_trgm word_similarity가 KEYWORD_MIN_SIMILARITY 이상인 공개 영상 청크(높은 순). `<%`가 GIN 인덱스를 쓰도록 하한을
   * 이 트랜잭션에만 설정한다(SET LOCAL)
   */
  findKeywordCandidates(query: string): Promise<SearchCandidate[]> {
    return dbWrite(getTableName(chunks), '검색 글자 후보 조회', () =>
      this.db.transaction(async (transaction) => {
        await transaction.execute(
          sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(KEYWORD_MIN_SIMILARITY)}, TRUE)`,
        )
        return transaction
          .select(candidateFields)
          .from(chunks)
          .where(
            and(
              inArray(chunks.videoId, this.publicVideos.buildPublicVideoIds()),
              sql`${query} <% ${chunks.text}`,
            ),
          )
          .orderBy(sql`word_similarity(${query}, ${chunks.text}) DESC`, asc(chunks.id))
          .limit(SEARCH_CANDIDATE_LIMIT)
      }),
    )
  }
}
