// Postgres `search` 스키마 테이블 정의(Drizzle). 확장 vector·pg_trgm은 infra/postgres/init이 만든다(마이그레이션은 만들지 않는다).
import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  customType,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  unique,
  vector,
} from 'drizzle-orm/pg-core'

/**
 * 임베딩 차원. 열 타입이라 스키마에 고정한다(모델을 바꿔 차원이 달라지면 마이그레이션과 재색인이 함께 필요하다).
 * 값의 정본은 apps/embedder/model-manifest.json의 dimensions다
 */
export const EMBEDDING_DIMENSIONS = 384

/** HNSW 그래프 매개변수(LOAD-2 실험 시작값: ef_construction 128·m 24는 생성 시간 대비 재현율 이득이 작았다) */
const HNSW_M = 16
const HNSW_EF_CONSTRUCTION = 64

export const search = pgSchema('search')

/** Postgres tsvector. 값은 낱말 집합 리터럴(`'ab' 'bc'`)로 쓰고 읽지 않는다 */
const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector'
  },
})

/** 영상별 색인 기록. 원천 리비전·모델이 이 행과 다르면 jobs 대조 주기가 다시 색인한다 */
export const videoIndex = search.table('video_index', {
  videoId: text('video_id').primaryKey(),
  transcriptRevisionId: bigint('transcript_revision_id', { mode: 'number' }),
  summaryRevisionId: bigint('summary_revision_id', { mode: 'number' }).notNull(),
  modelId: text('model_id').notNull(),
  chunkCount: integer('chunk_count').notNull(),
  indexedAt: timestamp('indexed_at', { withTimezone: true }).notNull(),
})

/** 검색 청크: 전사 청크(원본 세그먼트 시각 보존)와 영상 제목·요약 청크(meta, 시각 없음) */
export const chunks = search.table(
  'chunks',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    videoId: text('video_id')
      .notNull()
      .references(() => videoIndex.videoId, { onDelete: 'cascade' }),
    kind: text('kind').$type<'transcript' | 'meta'>().notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    startMs: integer('start_ms'),
    endMs: integer('end_ms'),
    text: text('text').notNull(),
    tokenCount: integer('token_count').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    modelId: text('model_id').notNull(),
  },
  (table) => [
    // video_id로 시작해 영상별 삭제·조회 인덱스를 겸한다(따로 video_id 인덱스를 두지 않는다)
    unique('chunks_video_kind_index_unique').on(table.videoId, table.kind, table.chunkIndex),
    index('chunks_text_trgm_idx').using('gin', table.text.op('gin_trgm_ops')),
    // 이름은 운영 일일 요약이 pg_stat_user_indexes.idx_scan으로 사용 여부를 추적하므로 바꾸지 않는다
    index('chunks_embedding_hnsw_idx')
      .using('hnsw', table.embedding.op('vector_cosine_ops'))
      .with({ m: HNSW_M, ef_construction: HNSW_EF_CONSTRUCTION }),
    check(
      'chunks_kind_time_check',
      sql`(${table.kind} = 'transcript' AND ${table.startMs} IS NOT NULL AND ${table.endMs} IS NOT NULL)
        OR (${table.kind} = 'meta' AND ${table.startMs} IS NULL AND ${table.endMs} IS NULL)`,
    ),
  ],
)

/**
 * 청크별 글자 검색 낱말(위치 없는 2-gram 집합, domain/search-terms.ts). 글자 후보가 넓은 chunks 행(글·벡터)을 읽지 않고
 * GIN 비트맵만으로 맞히도록 좁은 표로 둔다. video_id는 공개 영상 필터용 사본이다(청크 교체와 같은 트랜잭션에서 쓴다)
 */
export const chunkTerms = search.table(
  'chunk_terms',
  {
    chunkId: bigint('chunk_id', { mode: 'number' })
      .primaryKey()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    videoId: text('video_id').notNull(),
    terms: tsvector('terms').notNull(),
  },
  // fastupdate를 끈다: 대기 목록이 쌓이면(백필·재색인 직후, autovacuum 전) 질의마다 목록을 훑고 플래너가 순차 스캔 + 행마다
  // tsvector 해제를 골라 3.6k에서 17ms → 100ms가 된다(LOAD-2a 실측). 쓰기는 청크마다 색인을 바로 갱신한다
  (table) => [index('chunk_terms_terms_idx').using('gin', table.terms).with({ fastupdate: false })],
)
