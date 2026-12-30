// 검색 후보 조회: 벡터(거리 Top-N을 HNSW로 고른 뒤 하한)와 글자(좁은 낱말 표 2-gram AND → idf 점수 → word_similarity 재정렬).
// 공개 영상 ID 목록(요청마다 서비스가 한 번 읽는다)을 배열 파라미터 하나로 걸어 Top-N 전에 거른다.
import { Inject, Injectable } from '@nestjs/common'
import {
  type AnyColumn,
  and,
  asc,
  cosineDistance,
  eq,
  getTableName,
  type SQL,
  sql,
} from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import {
  KEYWORD_COMMON_TERM_RATIO,
  KEYWORD_COVERAGE_STOP_RATIO,
  KEYWORD_RERANK_LIMIT,
  type KeywordCandidate,
  SEARCH_CANDIDATE_LIMIT,
  type SearchCandidate,
  VECTOR_MIN_SIMILARITY,
} from '../domain/search-result.js'
import type { QueryTerm } from '../domain/search-terms.js'
import { chunks, chunkTerms, videoIndex } from '../schema/search.schema.js'
import { toTsqueryLiteral } from './search-terms.mapper.js'

/** 글자 후보 SQL이 돌려주는 행(raw execute라 bigint id는 문자열) */
interface KeywordCandidateRow extends Record<string, unknown> {
  chunk_id: string
  video_id: string
  kind: 'transcript' | 'meta'
  chunk_index: number
  start_ms: number | null
  text: string
  coverage: number
}

/** HNSW 탐색 폭(LOAD-2 실험 시작값. 200으로 올려도 실제 후보 재현율이 같았다) */
const HNSW_EF_SEARCH = 100
/** 공개·모델 필터로 그래프 후보가 모자라면 더 탐색한다(pgvector 0.8, 순서는 바깥 정렬이 맞춘다) */
const HNSW_ITERATIVE_SCAN = 'relaxed_order'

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
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * 질의 벡터와 cosine 유사도가 VECTOR_MIN_SIMILARITY 이상인 공개 영상 청크(가까운 순). 질의와 같은 모델로 만든 청크만 비교한다
   * (모델 교체 뒤 재색인이 끝나기 전의 옛 청크는 벡터 공간이 달라 글자 검색으로만 나온다).
   * 안쪽은 거리만으로 Top-N을 골라 HNSW 인덱스를 탈 수 있게 하고(하한·id 정렬을 안쪽에 두면 순차 스캔만 가능), 하한은 바깥에서 거른다
   */
  findVectorCandidates(
    embedding: number[],
    modelId: string,
    publicVideoIds: readonly string[],
  ): Promise<SearchCandidate[]> {
    const distance = cosineDistance(chunks.embedding, embedding)
    return dbWrite(getTableName(chunks), '검색 벡터 후보 조회', () =>
      this.db.transaction(async (transaction) => {
        await transaction.execute(
          sql`SELECT set_config('hnsw.ef_search', ${String(HNSW_EF_SEARCH)}, TRUE), set_config('hnsw.iterative_scan', ${HNSW_ITERATIVE_SCAN}, TRUE)`,
        )
        const nearest = transaction
          .select({ ...candidateFields, distance: sql<number>`${distance}`.as('distance') })
          .from(chunks)
          .where(and(eq(chunks.modelId, modelId), equalsAny(chunks.videoId, publicVideoIds)))
          .orderBy(distance)
          .limit(SEARCH_CANDIDATE_LIMIT)
          .as('nearest')
        return transaction
          .select({
            chunkId: nearest.chunkId,
            videoId: nearest.videoId,
            kind: nearest.kind,
            chunkIndex: nearest.chunkIndex,
            startMs: nearest.startMs,
            text: nearest.text,
          })
          .from(nearest)
          .where(sql`${nearest.distance} <= ${1 - VECTOR_MIN_SIMILARITY}`)
          .orderBy(asc(nearest.distance), asc(nearest.chunkId))
      }),
    )
  }

  /**
   * 질의 낱말로 고른 공개 영상 청크 Top-N과 각 커버리지. 낱말별 문서 빈도(df)는 GIN으로 전부 센다(LIMIT로 세면 작은 표에서
   * 순차 스캔 + TOAST 해제를 고른다). df 비율이 KEYWORD_COMMON_TERM_RATIO를 넘는 낱말은 빼되 가장 드문 기본 낱말은 남기고,
   * 맞힌 낱말 idf 합 상위 KEYWORD_RERANK_LIMIT개를 word_similarity로 다시 정렬한다. 전체 청크 수는 색인 기록의 합이다
   * (pg_class 추정치는 ANALYZE 전 -1이고, ts_stat은 224MB에서 OOM이다). 커버리지 기준 낱말은 df 비율이
   * KEYWORD_COVERAGE_STOP_RATIO 이하인 기본 낱말(df 0 포함)이고, 하나도 없으면(질의가 흔한 핵심어뿐: `클로드 코드`)
   * 가장 드문 기본 낱말 하나로 잰다. 0이면 그런 질의가 컷오프에서 늘 비기 때문이다
   */
  async findKeywordCandidates(
    query: string,
    terms: readonly QueryTerm[],
    publicVideoIds: readonly string[],
  ): Promise<KeywordCandidate[]> {
    const termRows = JSON.stringify(
      terms.map(({ lexemes, isPair }, index) => ({
        idx: index,
        is_pair: isPair,
        tsq: toTsqueryLiteral(lexemes),
      })),
    )
    const result = await dbWrite(getTableName(chunkTerms), '검색 글자 후보 조회', () =>
      this.db.execute<KeywordCandidateRow>(sql`
        WITH corpus AS (
          SELECT GREATEST(COALESCE(SUM(${videoIndex.chunkCount}), 0), 1)::FLOAT8 AS n FROM ${videoIndex}
        ),
        query_terms AS (
          SELECT term.idx, term.is_pair, term.tsq::TSQUERY AS tsq
          FROM jsonb_to_recordset(${termRows}::JSONB) AS term(idx INT, is_pair BOOLEAN, tsq TEXT)
        ),
        counted AS (
          SELECT query_terms.*,
            (SELECT COUNT(*) FROM ${chunkTerms} WHERE ${chunkTerms.terms} @@ query_terms.tsq)::FLOAT8 AS df
          FROM query_terms
        ),
        rarest AS (
          SELECT idx FROM counted WHERE NOT is_pair AND df > 0 ORDER BY df, idx LIMIT 1
        ),
        kept AS (
          SELECT counted.*,
            LN(1 + (corpus.n - counted.df + 0.5) / (counted.df + 0.5)) AS idf,
            NOT counted.is_pair AND counted.df / corpus.n <= ${KEYWORD_COVERAGE_STOP_RATIO} AS in_coverage
          FROM counted, corpus
          WHERE counted.df / corpus.n <= ${KEYWORD_COMMON_TERM_RATIO}
            OR counted.idx IN (SELECT idx FROM rarest)
        ),
        covering AS (
          SELECT kept.*,
            kept.in_coverage OR (
              kept.idx IN (SELECT idx FROM rarest) AND NOT EXISTS (SELECT 1 FROM kept AS base WHERE base.in_coverage)
            ) AS is_covering
          FROM kept
        ),
        coverage_total AS (
          SELECT COALESCE(SUM(idf) FILTER (WHERE is_covering), 0) AS total FROM covering
        ),
        hits AS (
          SELECT ${chunkTerms.chunkId} AS chunk_id,
            SUM(covering.idf) AS score,
            COALESCE(SUM(covering.idf) FILTER (WHERE covering.is_covering), 0) AS covered
          FROM covering
          JOIN ${chunkTerms} ON ${chunkTerms.terms} @@ covering.tsq
          WHERE covering.df > 0
            AND ${equalsAny(chunkTerms.videoId, publicVideoIds)}
          GROUP BY ${chunkTerms.chunkId}
        ),
        top_hits AS (
          SELECT hits.chunk_id,
            COALESCE(hits.covered / NULLIF(coverage_total.total, 0), 0) AS coverage
          FROM hits, coverage_total
          ORDER BY hits.score DESC, hits.chunk_id
          LIMIT ${KEYWORD_RERANK_LIMIT}
        )
        SELECT ${chunks.id} AS chunk_id, ${chunks.videoId} AS video_id, ${chunks.kind} AS kind,
          ${chunks.chunkIndex} AS chunk_index, ${chunks.startMs} AS start_ms, ${chunks.text} AS text,
          top_hits.coverage::FLOAT8 AS coverage
        FROM top_hits
        JOIN ${chunks} ON ${chunks.id} = top_hits.chunk_id
        ORDER BY word_similarity(${query}, ${chunks.text}) DESC, ${chunks.id}
        LIMIT ${SEARCH_CANDIDATE_LIMIT}
      `),
    )
    return result.rows.map((row) => ({
      chunkId: Number(row.chunk_id),
      videoId: row.video_id,
      kind: row.kind,
      chunkIndex: row.chunk_index,
      startMs: row.start_ms,
      text: row.text,
      coverage: row.coverage,
    }))
  }
}

/**
 * 컬럼 = ANY(배열 파라미터 하나). drizzle의 inArray는 값마다 바인드 파라미터를 하나씩 써서 공개 영상이 늘면 상한(65,535)에 닿는다.
 * 값 목록이라 플래너가 행 수를 알고 인덱스(chunk_terms GIN, HNSW)를 고른다
 */
function equalsAny(column: AnyColumn, values: readonly string[]): SQL {
  return sql`${column} = ANY(${sql.param(values)}::TEXT[])`
}
