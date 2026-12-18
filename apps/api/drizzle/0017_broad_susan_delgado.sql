CREATE TABLE "catalog"."video_stats" (
	"video_id" text PRIMARY KEY NOT NULL,
	"view_count" bigint,
	"like_count" bigint,
	"comment_count" bigint,
	"fetched_at" timestamp with time zone,
	"missing_since" timestamp with time zone,
	CONSTRAINT "video_stats_sample_state_check" CHECK (
        ("catalog"."video_stats"."fetched_at" IS NULL AND "catalog"."video_stats"."view_count" IS NULL
          AND "catalog"."video_stats"."like_count" IS NULL AND "catalog"."video_stats"."comment_count" IS NULL
          AND "catalog"."video_stats"."missing_since" IS NOT NULL)
        OR ("catalog"."video_stats"."fetched_at" IS NOT NULL AND "catalog"."video_stats"."view_count" IS NOT NULL)
      )
);
--> statement-breakpoint
CREATE TABLE "catalog"."video_stats_history" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "catalog"."video_stats_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"video_id" text NOT NULL,
	"view_count" bigint NOT NULL,
	"like_count" bigint,
	"comment_count" bigint,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog"."video_stats_schedule" (
	"id" integer PRIMARY KEY NOT NULL,
	"last_succeeded_at" timestamp with time zone,
	"last_failed_at" timestamp with time zone,
	CONSTRAINT "video_stats_schedule_singleton_check" CHECK ("catalog"."video_stats_schedule"."id" = 1)
);
--> statement-breakpoint
CREATE INDEX "video_stats_history_video_fetched_idx" ON "catalog"."video_stats_history" USING btree ("video_id","fetched_at");
--> statement-breakpoint
COMMENT ON TABLE "catalog"."video_stats" IS '공개 대상 영상별 마지막 YouTube 통계와 응답 누락 시각.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats"."video_id" IS 'YouTube 영상 ID.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats"."view_count" IS '마지막 조회수. 수집 전에 누락된 영상은 NULL.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats"."like_count" IS '마지막 좋아요 수. 숨김 또는 미수집이면 NULL.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats"."comment_count" IS '마지막 댓글 수. 공개되지 않거나 미수집이면 NULL.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats"."fetched_at" IS '마지막으로 수치를 받은 요청의 시작 시각. 수집 전에 누락된 영상은 NULL.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats"."missing_since" IS '연속해서 응답에서 누락되기 시작한 요청의 시각. 응답에 다시 나오면 NULL.';
--> statement-breakpoint
COMMENT ON CONSTRAINT "video_stats_sample_state_check" ON "catalog"."video_stats" IS '수집 전 누락은 모든 수치와 수집 시각이 NULL이며 누락 시각이 필수다. 수집된 통계는 조회수와 수집 시각이 필수다.';
--> statement-breakpoint
COMMENT ON TABLE "catalog"."video_stats_history" IS 'YouTube 응답에서 수치를 받은 영상의 통계 수집 이력.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_history"."id" IS '수집 이력 행 식별자.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_history"."video_id" IS 'YouTube 영상 ID.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_history"."view_count" IS '수집 시점의 조회수.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_history"."like_count" IS '수집 시점의 좋아요 수. 숨김이면 NULL.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_history"."comment_count" IS '수집 시점의 댓글 수. 응답에 없으면 NULL.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_history"."fetched_at" IS '수치를 받은 요청의 시작 시각.';
--> statement-breakpoint
COMMENT ON TABLE "catalog"."video_stats_schedule" IS '영상 통계 실행 간격을 보존하고 여러 jobs 프로세스의 실행을 직렬화하는 단일 행.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_schedule"."id" IS '단일 행 식별자(1).';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_schedule"."last_succeeded_at" IS '모든 묶음이 성공한 마지막 주기의 완료 시각.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."video_stats_schedule"."last_failed_at" IS '마지막 주기 실패 시각. 다음 성공 때 NULL로 초기화.';
--> statement-breakpoint
-- 첫 수집과 동시성 판정에 사용할 단일 일정 행.
INSERT INTO "catalog"."video_stats_schedule" ("id") VALUES (1) ON CONFLICT DO NOTHING;
