// Postgres `search` 스키마 테이블 정의(Drizzle). 확장 vector·pg_trgm은 infra/postgres/init이 만든다(마이그레이션은 만들지 않는다).
import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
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

export const search = pgSchema('search')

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
    check(
      'chunks_kind_time_check',
      sql`(${table.kind} = 'transcript' AND ${table.startMs} IS NOT NULL AND ${table.endMs} IS NOT NULL)
        OR (${table.kind} = 'meta' AND ${table.startMs} IS NULL AND ${table.endMs} IS NULL)`,
    ),
  ],
)
