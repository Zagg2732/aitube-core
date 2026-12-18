CREATE TABLE "catalog"."category_decisions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "catalog"."category_decisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"video_id" text NOT NULL,
	"category" text NOT NULL,
	"classification_revision_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_decisions_category_check" CHECK ("catalog"."category_decisions"."category" IN ('DEV', 'NEWS', 'WORK', 'CREATE', 'TALK', 'ETC', 'UNCLASSIFIED'))
);
--> statement-breakpoint
CREATE INDEX "category_decisions_video_latest_idx" ON "catalog"."category_decisions" USING btree ("video_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
COMMENT ON TABLE "catalog"."category_decisions" IS '영상별 관리자 분류 결정 이력';
