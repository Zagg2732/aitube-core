CREATE TABLE "discovery"."runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"query" text NOT NULL,
	"status" text DEFAULT 'started' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"search_count" integer,
	"unique_channel_count" integer,
	"evaluated_count" integer,
	"inserted_count" integer,
	"updated_count" integer,
	"skipped_count" integer,
	"estimated_quota_units" integer,
	"failure_stage" text,
	"failure_code" text,
	CONSTRAINT "runs_status_check" CHECK ("discovery"."runs"."status" in ('started', 'succeeded', 'failed')),
	CONSTRAINT "runs_failure_stage_check" CHECK ("discovery"."runs"."failure_stage" is null or "discovery"."runs"."failure_stage" in ('search', 'channels', 'evaluate', 'save')),
	CONSTRAINT "runs_failure_code_check" CHECK ("discovery"."runs"."failure_code" is null or "discovery"."runs"."failure_code" in ('raw_log_save_failed', 'quota_exceeded', 'youtube_api_error', 'db_write_failed', 'unexpected')),
	CONSTRAINT "runs_counts_check" CHECK ("discovery"."runs"."search_count" >= 0 and "discovery"."runs"."unique_channel_count" >= 0 and "discovery"."runs"."evaluated_count" >= 0
        and "discovery"."runs"."inserted_count" >= 0 and "discovery"."runs"."updated_count" >= 0 and "discovery"."runs"."skipped_count" >= 0
        and "discovery"."runs"."estimated_quota_units" >= 0),
	CONSTRAINT "runs_state_check" CHECK (("discovery"."runs"."status" = 'started' and "discovery"."runs"."finished_at" is null
          and "discovery"."runs"."failure_stage" is null and "discovery"."runs"."failure_code" is null)
        or ("discovery"."runs"."status" = 'succeeded' and "discovery"."runs"."finished_at" is not null
          and "discovery"."runs"."failure_stage" is null and "discovery"."runs"."failure_code" is null
          and "discovery"."runs"."search_count" is not null and "discovery"."runs"."unique_channel_count" is not null
          and "discovery"."runs"."evaluated_count" is not null and "discovery"."runs"."inserted_count" is not null
          and "discovery"."runs"."updated_count" is not null and "discovery"."runs"."skipped_count" is not null
          and "discovery"."runs"."estimated_quota_units" is not null)
        or ("discovery"."runs"."status" = 'failed' and "discovery"."runs"."finished_at" is not null
          and "discovery"."runs"."failure_stage" is not null and "discovery"."runs"."failure_code" is not null
          and "discovery"."runs"."inserted_count" is null and "discovery"."runs"."updated_count" is null
          and "discovery"."runs"."skipped_count" is null and "discovery"."runs"."estimated_quota_units" is null))
);
