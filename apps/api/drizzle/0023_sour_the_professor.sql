CREATE TABLE "search"."chunk_terms" (
	"chunk_id" bigint PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL,
	"terms" "tsvector" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "search"."chunk_terms" ADD CONSTRAINT "chunk_terms_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "search"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chunk_terms_terms_idx" ON "search"."chunk_terms" USING gin ("terms") WITH (fastupdate=false);--> statement-breakpoint
CREATE INDEX "chunks_embedding_hnsw_idx" ON "search"."chunks" USING hnsw ("embedding" vector_cosine_ops) WITH (m=16,ef_construction=64);--> statement-breakpoint
-- 테이블·열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON TABLE "search"."chunk_terms" IS '청크별 글자 검색 낱말(위치 없는 2-gram 집합). 청크 교체와 같은 트랜잭션에서 쓰고 청크가 지워지면 함께 지워진다.';--> statement-breakpoint
COMMENT ON COLUMN "search"."chunk_terms"."video_id" IS '청크의 영상(search.chunks.video_id 사본, 공개 영상 필터용).';--> statement-breakpoint
COMMENT ON COLUMN "search"."chunk_terms"."terms" IS '한글 연속열 2-gram·경계 2-gram·영숫자 낱말 집합(apps/api search/domain/search-terms.ts buildIndexTerms).';
