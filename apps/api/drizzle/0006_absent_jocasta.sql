CREATE TABLE "pipeline"."completion_receipts" (
	"job_key" text NOT NULL,
	"generation" integer NOT NULL,
	"lease_epoch" integer NOT NULL,
	"lease_token_hash" text NOT NULL,
	"digest" text NOT NULL,
	"revision_id" bigint NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "completion_receipts_pkey" PRIMARY KEY("job_key","generation"),
	CONSTRAINT "completion_receipts_revision_id_unique" UNIQUE("revision_id"),
	CONSTRAINT "completion_receipts_lease_token_hash_check" CHECK ("pipeline"."completion_receipts"."lease_token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "completion_receipts_digest_check" CHECK ("pipeline"."completion_receipts"."digest" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "pipeline"."pipeline_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"summary_model" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipeline_settings_singleton_check" CHECK ("pipeline"."pipeline_settings"."id" = 1),
	CONSTRAINT "pipeline_settings_summary_model_check" CHECK ("pipeline"."pipeline_settings"."summary_model" ~ '^[A-Za-z0-9]+([._:/-][A-Za-z0-9]+)*$' AND CHAR_LENGTH("pipeline"."pipeline_settings"."summary_model") <= 64)
);
--> statement-breakpoint
CREATE TABLE "pipeline"."transcript_revisions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pipeline"."transcript_revisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_key" text NOT NULL,
	"generation" integer NOT NULL,
	"lease_epoch" integer NOT NULL,
	"video_id" text NOT NULL,
	"whisper_model" text NOT NULL,
	"language" text NOT NULL,
	"transcript" jsonb NOT NULL,
	"digest" text NOT NULL,
	"worker_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "transcript_revisions_job_generation_unique" UNIQUE("job_key","generation"),
	CONSTRAINT "transcript_revisions_digest_check" CHECK ("pipeline"."transcript_revisions"."digest" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" DROP CONSTRAINT "jobs_state_check";--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_job_key_jobs_job_key_fk" FOREIGN KEY ("job_key") REFERENCES "pipeline"."jobs"("job_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_revision_id_transcript_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "pipeline"."transcript_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."transcript_revisions" ADD CONSTRAINT "transcript_revisions_job_key_jobs_job_key_fk" FOREIGN KEY ("job_key") REFERENCES "pipeline"."jobs"("job_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."transcript_revisions" ADD CONSTRAINT "transcript_revisions_worker_id_workers_worker_id_fk" FOREIGN KEY ("worker_id") REFERENCES "pipeline"."workers"("worker_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transcript_revisions_video_id_idx" ON "pipeline"."transcript_revisions" USING btree ("video_id");--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_completed_lease_check" CHECK ("pipeline"."jobs"."state" <> 'COMPLETED' OR ("pipeline"."jobs"."lease_token_hash" IS NULL AND "pipeline"."jobs"."lease_owner" IS NULL AND "pipeline"."jobs"."lease_expires_at" IS NULL AND "pipeline"."jobs"."deadline_at" IS NULL));--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_state_check" CHECK ("pipeline"."jobs"."state" IN ('QUEUED', 'RUNNING', 'COMPLETED'));--> statement-breakpoint
-- 시드(생성 SQL 뒤에 덧붙인 유일한 수동 문장, 스냅샷과 무관): 요약 모델 기본값 1행. 이미 있으면 바꾸지 않는다
INSERT INTO "pipeline"."pipeline_settings" ("id", "summary_model") VALUES (1, 'gemma4:12b') ON CONFLICT ("id") DO NOTHING;
