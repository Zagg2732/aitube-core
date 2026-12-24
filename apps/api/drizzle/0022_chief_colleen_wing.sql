CREATE SCHEMA "search";
--> statement-breakpoint
CREATE TABLE "search"."chunks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "search"."chunks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"video_id" text NOT NULL,
	"kind" text NOT NULL,
	"chunk_index" integer NOT NULL,
	"start_ms" integer,
	"end_ms" integer,
	"text" text NOT NULL,
	"token_count" integer NOT NULL,
	"embedding" vector(384) NOT NULL,
	"model_id" text NOT NULL,
	CONSTRAINT "chunks_video_kind_index_unique" UNIQUE("video_id","kind","chunk_index"),
	CONSTRAINT "chunks_kind_time_check" CHECK (("search"."chunks"."kind" = 'transcript' AND "search"."chunks"."start_ms" IS NOT NULL AND "search"."chunks"."end_ms" IS NOT NULL)
        OR ("search"."chunks"."kind" = 'meta' AND "search"."chunks"."start_ms" IS NULL AND "search"."chunks"."end_ms" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "search"."video_index" (
	"video_id" text PRIMARY KEY NOT NULL,
	"transcript_revision_id" bigint,
	"summary_revision_id" bigint NOT NULL,
	"model_id" text NOT NULL,
	"chunk_count" integer NOT NULL,
	"indexed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "search"."chunks" ADD CONSTRAINT "chunks_video_id_video_index_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "search"."video_index"("video_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chunks_text_trgm_idx" ON "search"."chunks" USING gin ("text" gin_trgm_ops);--> statement-breakpoint
-- 테이블·열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON TABLE "search"."video_index" IS '영상별 검색 색인 기록. 원천(대표 전사·요약 리비전)이나 임베딩 모델이 이 행과 다르면 jobs 대조 주기가 그 영상을 다시 색인한다.';--> statement-breakpoint
COMMENT ON COLUMN "search"."video_index"."transcript_revision_id" IS '색인에 쓴 반복이 아닌 최신 전사 리비전(pipeline.transcript_revisions.id). 없으면 NULL(제목·요약 청크만).';--> statement-breakpoint
COMMENT ON COLUMN "search"."video_index"."summary_revision_id" IS '색인에 쓴 대표 요약 리비전(pipeline.summary_revisions.id).';--> statement-breakpoint
COMMENT ON COLUMN "search"."video_index"."model_id" IS '임베딩 모델 식별자(<repository>@<revision>:<dtype>, embedder 응답 model).';--> statement-breakpoint
COMMENT ON TABLE "search"."chunks" IS '검색 청크와 임베딩. 영상 하나의 청크는 한 트랜잭션에서 통째로 교체한다. 전사 청크는 원본 세그먼트 시각을, 제목·요약(meta) 청크는 시각 없이 둔다.';--> statement-breakpoint
COMMENT ON COLUMN "search"."chunks"."kind" IS 'transcript(전사 세그먼트 묶음, 인접 청크와 1세그먼트 겹침) 또는 meta(영상 제목·요약).';--> statement-breakpoint
COMMENT ON COLUMN "search"."chunks"."token_count" IS 'embedder가 센 passage 토큰 수(접두사·특수 토큰 포함, 480 이하).';--> statement-breakpoint
COMMENT ON COLUMN "search"."chunks"."embedding" IS 'passage 임베딩(mean pooling + L2 정규화, 384차원).';
