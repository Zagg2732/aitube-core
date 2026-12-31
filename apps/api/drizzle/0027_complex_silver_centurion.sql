ALTER TABLE "discovery"."channel_collections" ADD COLUMN "new_video_count" integer;--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" ADD CONSTRAINT "channel_collections_new_video_count_check" CHECK ("discovery"."channel_collections"."new_video_count" IS NULL OR ("discovery"."channel_collections"."new_video_count" >= 0 AND "discovery"."channel_collections"."state" = 'collected'));--> statement-breakpoint
-- 열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON COLUMN "discovery"."channel_collections"."new_video_count" IS '이번 수집에서 전사 잡이 새로 생긴 영상 수(collected만, 재대기·건너뜀 제외). 이 열이 생기기 전의 행은 NULL(기록 전).';
