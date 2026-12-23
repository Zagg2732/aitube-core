ALTER TABLE "discovery"."collected_videos" ADD COLUMN "view_count" bigint;--> statement-breakpoint
ALTER TABLE "discovery"."collected_videos" ADD COLUMN "like_count" bigint;--> statement-breakpoint
ALTER TABLE "discovery"."collected_videos" ADD COLUMN "comment_count" bigint;--> statement-breakpoint
ALTER TABLE "discovery"."collected_videos" ADD COLUMN "stats_fetched_at" timestamp with time zone;--> statement-breakpoint
-- 열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON COLUMN "discovery"."collected_videos"."view_count" IS '조회수: 영상 수집 시점에 YouTube videos.list statistics로 받은 값(스냅샷). 정기 갱신 최신 값은 catalog.video_stats. 이 칸 도입 전 수집 행은 NULL';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."collected_videos"."like_count" IS '좋아요 수: 영상 수집 시점에 YouTube videos.list statistics로 받은 값(스냅샷). 정기 갱신 최신 값은 catalog.video_stats. 채널이 숨겼으면 NULL';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."collected_videos"."comment_count" IS '댓글 수: 영상 수집 시점에 YouTube videos.list statistics로 받은 값(스냅샷). 정기 갱신 최신 값은 catalog.video_stats. 숨겼거나 댓글이 꺼져 있으면 NULL';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."collected_videos"."stats_fetched_at" IS '위 수집 시점 통계(view_count·like_count·comment_count)를 받은 시각(videos.list 원본 로그 fetchedAt)';
