ALTER TABLE "discovery"."channel_candidates" DROP CONSTRAINT "channel_candidates_decision_check";--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" DROP CONSTRAINT "human_labels_status_check";--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" DROP CONSTRAINT "human_labels_reason_code_check";--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" DROP CONSTRAINT "human_labels_reason_check";--> statement-breakpoint
ALTER TABLE "discovery"."runs" DROP CONSTRAINT "runs_status_check";--> statement-breakpoint
ALTER TABLE "discovery"."runs" DROP CONSTRAINT "runs_failure_stage_check";--> statement-breakpoint
ALTER TABLE "discovery"."runs" DROP CONSTRAINT "runs_failure_code_check";--> statement-breakpoint
ALTER TABLE "discovery"."runs" DROP CONSTRAINT "runs_counts_check";--> statement-breakpoint
ALTER TABLE "discovery"."runs" DROP CONSTRAINT "runs_state_check";--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" ADD COLUMN "channel_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "discovery"."channel_candidates" ADD CONSTRAINT "channel_candidates_decision_check" CHECK ("discovery"."channel_candidates"."decision" IN ('pass', 'review', 'reject'));--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" ADD CONSTRAINT "human_labels_channel_snapshot_check" CHECK ("discovery"."human_labels"."channel_snapshot" IS NULL OR "discovery"."human_labels"."status" = 'approved');--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" ADD CONSTRAINT "human_labels_status_check" CHECK ("discovery"."human_labels"."status" IN ('approved', 'on_hold', 'rejected', 'reset'));--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" ADD CONSTRAINT "human_labels_reason_code_check" CHECK ("discovery"."human_labels"."reason_code" IS NULL OR "discovery"."human_labels"."reason_code" IN ('TOPIC_FIT', 'NEEDS_MORE_CHECK', 'TOPIC_MISMATCH', 'NEEDS_RE_REVIEW'));--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" ADD CONSTRAINT "human_labels_reason_check" CHECK (("discovery"."human_labels"."reason_code" IS NOT NULL OR "discovery"."human_labels"."reason_text" IS NOT NULL)
        AND ("discovery"."human_labels"."reason_text" IS NULL OR BTRIM("discovery"."human_labels"."reason_text") <> '')
        AND ("discovery"."human_labels"."reason_code" IS NULL OR (status = 'approved' AND reason_code IN ('TOPIC_FIT')) OR (status = 'on_hold' AND reason_code IN ('NEEDS_MORE_CHECK')) OR (status = 'rejected' AND reason_code IN ('TOPIC_MISMATCH')) OR (status = 'reset' AND reason_code IN ('NEEDS_RE_REVIEW'))));--> statement-breakpoint
ALTER TABLE "discovery"."runs" ADD CONSTRAINT "runs_status_check" CHECK ("discovery"."runs"."status" IN ('started', 'succeeded', 'failed'));--> statement-breakpoint
ALTER TABLE "discovery"."runs" ADD CONSTRAINT "runs_failure_stage_check" CHECK ("discovery"."runs"."failure_stage" IS NULL OR "discovery"."runs"."failure_stage" IN ('search', 'channels', 'evaluate', 'save'));--> statement-breakpoint
ALTER TABLE "discovery"."runs" ADD CONSTRAINT "runs_failure_code_check" CHECK ("discovery"."runs"."failure_code" IS NULL OR "discovery"."runs"."failure_code" IN ('raw_log_save_failed', 'quota_exceeded', 'youtube_api_error', 'db_write_failed', 'unexpected'));--> statement-breakpoint
ALTER TABLE "discovery"."runs" ADD CONSTRAINT "runs_counts_check" CHECK ("discovery"."runs"."search_count" >= 0 AND "discovery"."runs"."unique_channel_count" >= 0 AND "discovery"."runs"."evaluated_count" >= 0
        AND "discovery"."runs"."inserted_count" >= 0 AND "discovery"."runs"."updated_count" >= 0 AND "discovery"."runs"."skipped_count" >= 0
        AND "discovery"."runs"."estimated_quota_units" >= 0);--> statement-breakpoint
ALTER TABLE "discovery"."runs" ADD CONSTRAINT "runs_state_check" CHECK (("discovery"."runs"."status" = 'started' AND "discovery"."runs"."finished_at" IS NULL
          AND "discovery"."runs"."failure_stage" IS NULL AND "discovery"."runs"."failure_code" IS NULL)
        OR ("discovery"."runs"."status" = 'succeeded' AND "discovery"."runs"."finished_at" IS NOT NULL
          AND "discovery"."runs"."failure_stage" IS NULL AND "discovery"."runs"."failure_code" IS NULL
          AND "discovery"."runs"."search_count" IS NOT NULL AND "discovery"."runs"."unique_channel_count" IS NOT NULL
          AND "discovery"."runs"."evaluated_count" IS NOT NULL AND "discovery"."runs"."inserted_count" IS NOT NULL
          AND "discovery"."runs"."updated_count" IS NOT NULL AND "discovery"."runs"."skipped_count" IS NOT NULL
          AND "discovery"."runs"."estimated_quota_units" IS NOT NULL)
        OR ("discovery"."runs"."status" = 'failed' AND "discovery"."runs"."finished_at" IS NOT NULL
          AND "discovery"."runs"."failure_stage" IS NOT NULL AND "discovery"."runs"."failure_code" IS NOT NULL
          AND "discovery"."runs"."inserted_count" IS NULL AND "discovery"."runs"."updated_count" IS NULL
          AND "discovery"."runs"."skipped_count" IS NULL AND "discovery"."runs"."estimated_quota_units" IS NULL));--> statement-breakpoint
-- 열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON COLUMN "discovery"."human_labels"."channel_snapshot" IS '승인 당시 채널 정보 사본(approved 판정만, 이후 바뀌지 않음. 사본 도입 전 승인 기록은 NULL)';
