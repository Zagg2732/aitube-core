CREATE TABLE "discovery"."channel_collections" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "discovery"."channel_collections_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"channel_id" text NOT NULL,
	"reason" text NOT NULL,
	"approval_label_id" bigint NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"video_count" integer,
	"quota_units" integer,
	"revoked_at" timestamp with time zone,
	"revocation_handled_at" timestamp with time zone,
	CONSTRAINT "channel_collections_reason_check" CHECK ("discovery"."channel_collections"."reason" IN ('approval_schedule', 'manual')),
	CONSTRAINT "channel_collections_state_check" CHECK ("discovery"."channel_collections"."state" IN ('running', 'collected', 'failed')),
	CONSTRAINT "channel_collections_failure_code_check" CHECK ("discovery"."channel_collections"."failure_code" IS NULL OR "discovery"."channel_collections"."failure_code" IN ('api_key_missing', 'quota_exceeded', 'youtube_api_error', 'raw_log_save_failed', 'db_write_failed', 'interrupted', 'unexpected')),
	CONSTRAINT "channel_collections_counts_check" CHECK ("discovery"."channel_collections"."retry_count" >= 0 AND "discovery"."channel_collections"."video_count" >= 0 AND "discovery"."channel_collections"."quota_units" >= 0),
	CONSTRAINT "channel_collections_state_fields_check" CHECK (("discovery"."channel_collections"."state" = 'running') = ("discovery"."channel_collections"."finished_at" IS NULL)
        AND ("discovery"."channel_collections"."state" = 'failed') = ("discovery"."channel_collections"."failure_code" IS NOT NULL)
        AND ("discovery"."channel_collections"."state" = 'collected') = ("discovery"."channel_collections"."video_count" IS NOT NULL AND "discovery"."channel_collections"."quota_units" IS NOT NULL)),
	CONSTRAINT "channel_collections_revocation_check" CHECK ("discovery"."channel_collections"."revocation_handled_at" IS NULL OR "discovery"."channel_collections"."revoked_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "discovery"."collected_videos" (
	"video_id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"collection_id" bigint NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"thumbnail_url" text,
	"duration_seconds" integer NOT NULL,
	"collected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "collected_videos_duration_check" CHECK ("discovery"."collected_videos"."duration_seconds" > 0)
);
--> statement-breakpoint
CREATE TABLE "discovery"."collection_schedules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "discovery"."collection_schedules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"channel_id" text NOT NULL,
	"approval_label_id" bigint NOT NULL,
	"state" text DEFAULT 'scheduled' NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"collection_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_schedules_state_check" CHECK ("discovery"."collection_schedules"."state" IN ('scheduled', 'fired', 'skipped')),
	CONSTRAINT "collection_schedules_finished_check" CHECK (("discovery"."collection_schedules"."state" = 'scheduled') = ("discovery"."collection_schedules"."finished_at" IS NULL)),
	CONSTRAINT "collection_schedules_collection_check" CHECK ("discovery"."collection_schedules"."collection_id" IS NULL OR "discovery"."collection_schedules"."state" = 'fired')
);
--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" DROP CONSTRAINT "jobs_state_check";--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" ADD CONSTRAINT "channel_collections_channel_id_channel_candidates_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "discovery"."channel_candidates"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" ADD CONSTRAINT "channel_collections_approval_label_id_human_labels_id_fk" FOREIGN KEY ("approval_label_id") REFERENCES "discovery"."human_labels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery"."collected_videos" ADD CONSTRAINT "collected_videos_channel_id_channel_candidates_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "discovery"."channel_candidates"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery"."collected_videos" ADD CONSTRAINT "collected_videos_collection_id_channel_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "discovery"."channel_collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery"."collection_schedules" ADD CONSTRAINT "collection_schedules_channel_id_channel_candidates_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "discovery"."channel_candidates"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery"."collection_schedules" ADD CONSTRAINT "collection_schedules_approval_label_id_human_labels_id_fk" FOREIGN KEY ("approval_label_id") REFERENCES "discovery"."human_labels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery"."collection_schedules" ADD CONSTRAINT "collection_schedules_collection_id_channel_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "discovery"."channel_collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_collections_channel_idx" ON "discovery"."channel_collections" USING btree ("channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_collections_running_idx" ON "discovery"."channel_collections" USING btree ("channel_id") WHERE "discovery"."channel_collections"."state" = 'running';--> statement-breakpoint
CREATE INDEX "collected_videos_channel_idx" ON "discovery"."collected_videos" USING btree ("channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "collection_schedules_approval_label_idx" ON "discovery"."collection_schedules" USING btree ("approval_label_id");--> statement-breakpoint
CREATE INDEX "collection_schedules_channel_idx" ON "discovery"."collection_schedules" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "collection_schedules_due_idx" ON "discovery"."collection_schedules" USING btree ("run_at") WHERE "discovery"."collection_schedules"."state" = 'scheduled';--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_cancelled_lease_check" CHECK ("pipeline"."jobs"."state" <> 'CANCELLED' OR ("pipeline"."jobs"."lease_token_hash" IS NULL AND "pipeline"."jobs"."lease_owner" IS NULL AND "pipeline"."jobs"."lease_expires_at" IS NULL AND "pipeline"."jobs"."deadline_at" IS NULL));--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_state_check" CHECK ("pipeline"."jobs"."state" IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'));--> statement-breakpoint
-- 테이블·열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON TABLE "discovery"."channel_collections" IS '채널 수집 실행(채널 수집 기능 1번 = 1행). 승인 예약·수동 수집이 같은 기능을 부른다. 채널당 running 하나';--> statement-breakpoint
COMMENT ON TABLE "discovery"."collection_schedules" IS '2차 승인 뒤 5분 예약(승인 1건 = 1행). 시각이 되면 채널 수집 기능을 부르는 호출자';--> statement-breakpoint
COMMENT ON TABLE "discovery"."collected_videos" IS '승인 채널에서 수집한 영상(심사용 최근 영상 channel_videos와 별도). 키 video_id, 다시 수집하면 마지막 수집 값으로 덮는다';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."channel_collections"."reason" IS '수집을 부른 쪽: approval_schedule(승인 5분 예약), manual(관리자 수동 수집)';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."channel_collections"."approval_label_id" IS '시작할 때 채널의 최신 판정(승인) 기록';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."channel_collections"."retry_count" IS 'YouTube 호출을 다시 시도한 횟수';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."channel_collections"."revoked_at" IS '채널의 최신 판정이 승인이 아닌 것으로 바뀐 시각(대기 잡 취소 대상 표시)';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."channel_collections"."revocation_handled_at" IS '승인 취소 처리(대기 잡 취소, 그사이 재승인이면 취소 없음)를 마친 시각';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."collection_schedules"."collection_id" IS '이 예약이 시작한 수집 실행(시작하지 않았으면 NULL, 예약은 skipped)';
