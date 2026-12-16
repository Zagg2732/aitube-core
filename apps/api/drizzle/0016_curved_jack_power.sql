CREATE SCHEMA "catalog";
--> statement-breakpoint
CREATE TABLE "catalog"."featured_videos" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "catalog"."featured_videos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"video_id" text NOT NULL,
	"featured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"featured_by" text NOT NULL,
	"unfeatured_at" timestamp with time zone,
	"unfeatured_by" text,
	"reason_text" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "featured_videos_one_active_idx" ON "catalog"."featured_videos" USING btree ((1)) WHERE "catalog"."featured_videos"."unfeatured_at" IS NULL;
--> statement-breakpoint
COMMENT ON TABLE "catalog"."featured_videos" IS '추천 영상 지정 이력. 활성 지정은 최대 한 행이다.';
--> statement-breakpoint
COMMENT ON COLUMN "catalog"."featured_videos"."reason_text" IS '관리자가 선택 입력하는 추천 사유. AI 추천 예시로 사용할 수 있다.';
