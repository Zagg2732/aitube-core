CREATE TABLE "pipeline"."classification_revisions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pipeline"."classification_revisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_key" text NOT NULL,
	"generation" integer NOT NULL,
	"lease_epoch" integer NOT NULL,
	"video_id" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"category" text NOT NULL,
	"runner_up" text,
	"confidence" text NOT NULL,
	"reason" text NOT NULL,
	"digest" text NOT NULL,
	"worker_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "classification_revisions_job_generation_unique" UNIQUE("job_key","generation"),
	CONSTRAINT "classification_revisions_digest_check" CHECK ("pipeline"."classification_revisions"."digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "classification_revisions_category_check" CHECK ("pipeline"."classification_revisions"."category" IN ('DEV', 'NEWS', 'WORK', 'CREATE', 'TALK', 'ETC', 'UNCLASSIFIED')),
	CONSTRAINT "classification_revisions_runner_up_check" CHECK ("pipeline"."classification_revisions"."runner_up" IN ('DEV', 'NEWS', 'WORK', 'CREATE', 'TALK', 'ETC', 'UNCLASSIFIED') AND "pipeline"."classification_revisions"."runner_up" <> "pipeline"."classification_revisions"."category"),
	CONSTRAINT "classification_revisions_confidence_check" CHECK ("pipeline"."classification_revisions"."confidence" IN ('high', 'mid', 'low')),
	CONSTRAINT "classification_revisions_model_check" CHECK ("pipeline"."classification_revisions"."model" ~ '^[A-Za-z0-9]+([._:/-][A-Za-z0-9]+)*$' AND CHAR_LENGTH("pipeline"."classification_revisions"."model") <= 64 AND CHAR_LENGTH(REPLACE(REPLACE("pipeline"."classification_revisions"."model", ':', '%3A'), '/', '%2F')) <= 112),
	CONSTRAINT "classification_revisions_prompt_version_check" CHECK ("pipeline"."classification_revisions"."prompt_version" <> ''),
	CONSTRAINT "classification_revisions_reason_check" CHECK (BTRIM("pipeline"."classification_revisions"."reason") <> '')
);
--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" DROP CONSTRAINT "completion_receipts_revision_xor_check";--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" DROP CONSTRAINT "jobs_kind_check";--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" DROP CONSTRAINT "jobs_params_check";--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD COLUMN "classification_revision_id" bigint;--> statement-breakpoint
ALTER TABLE "pipeline"."classification_revisions" ADD CONSTRAINT "classification_revisions_job_key_jobs_job_key_fk" FOREIGN KEY ("job_key") REFERENCES "pipeline"."jobs"("job_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."classification_revisions" ADD CONSTRAINT "classification_revisions_worker_id_workers_worker_id_fk" FOREIGN KEY ("worker_id") REFERENCES "pipeline"."workers"("worker_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "classification_revisions_video_id_idx" ON "pipeline"."classification_revisions" USING btree ("video_id");--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_classification_revision_id_classification_revisions_id_fk" FOREIGN KEY ("classification_revision_id") REFERENCES "pipeline"."classification_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_classification_revision_id_unique" UNIQUE("classification_revision_id");--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_revision_xor_check" CHECK (NUM_NONNULLS("pipeline"."completion_receipts"."revision_id", "pipeline"."completion_receipts"."summary_revision_id", "pipeline"."completion_receipts"."classification_revision_id") = 1);--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_kind_check" CHECK ("pipeline"."jobs"."kind" IN ('transcribe', 'summarize', 'classify'));--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_params_check" CHECK (CASE WHEN JSONB_TYPEOF("pipeline"."jobs"."params") <> 'object' THEN FALSE WHEN "pipeline"."jobs"."kind" = 'transcribe' THEN ("pipeline"."jobs"."params" ?& ARRAY['videoId', 'whisperModel'] AND "pipeline"."jobs"."params" - ARRAY['videoId', 'whisperModel'] = '{}'::JSONB AND "pipeline"."jobs"."params" -> 'videoId' = TO_JSONB("pipeline"."jobs"."video_id") AND JSONB_TYPEOF("pipeline"."jobs"."params" -> 'whisperModel') = 'string' AND ("pipeline"."jobs"."params" ->> 'whisperModel') ~ '^[a-z0-9]+([._-][a-z0-9]+)*$' AND CHAR_LENGTH("pipeline"."jobs"."params" ->> 'whisperModel') <= 64 AND STRPOS("pipeline"."jobs"."job_key", 'transcribe-') = 1) WHEN "pipeline"."jobs"."kind" = 'summarize' THEN ("pipeline"."jobs"."params" ?& ARRAY['videoId', 'transcriptJobKey', 'summaryModel'] AND "pipeline"."jobs"."params" - ARRAY['videoId', 'transcriptJobKey', 'summaryModel'] = '{}'::JSONB AND "pipeline"."jobs"."params" -> 'videoId' = TO_JSONB("pipeline"."jobs"."video_id") AND JSONB_TYPEOF("pipeline"."jobs"."params" -> 'transcriptJobKey') = 'string' AND ("pipeline"."jobs"."params" ->> 'transcriptJobKey') ~ '^transcribe-[A-Za-z0-9_-]{11}-[a-z0-9]+([._-][a-z0-9]+)*$' AND CHAR_LENGTH("pipeline"."jobs"."params" ->> 'transcriptJobKey') <= 200 AND STRPOS("pipeline"."jobs"."params" ->> 'transcriptJobKey', 'transcribe-' || "pipeline"."jobs"."video_id" || '-') = 1 AND JSONB_TYPEOF("pipeline"."jobs"."params" -> 'summaryModel') = 'string' AND ("pipeline"."jobs"."params" ->> 'summaryModel') ~ '^[A-Za-z0-9]+([._:/-][A-Za-z0-9]+)*$' AND CHAR_LENGTH(("pipeline"."jobs"."params" ->> 'summaryModel')) <= 64 AND CHAR_LENGTH(REPLACE(REPLACE(("pipeline"."jobs"."params" ->> 'summaryModel'), ':', '%3A'), '/', '%2F')) <= 112 AND STRPOS("pipeline"."jobs"."job_key", 'summarize-') = 1) WHEN "pipeline"."jobs"."kind" = 'classify' THEN ("pipeline"."jobs"."params" ?& ARRAY['videoId', 'classificationModel'] AND "pipeline"."jobs"."params" - ARRAY['videoId', 'classificationModel'] = '{}'::JSONB AND "pipeline"."jobs"."params" -> 'videoId' = TO_JSONB("pipeline"."jobs"."video_id") AND JSONB_TYPEOF("pipeline"."jobs"."params" -> 'classificationModel') = 'string' AND ("pipeline"."jobs"."params" ->> 'classificationModel') ~ '^[A-Za-z0-9]+([._:/-][A-Za-z0-9]+)*$' AND CHAR_LENGTH(("pipeline"."jobs"."params" ->> 'classificationModel')) <= 64 AND CHAR_LENGTH(REPLACE(REPLACE(("pipeline"."jobs"."params" ->> 'classificationModel'), ':', '%3A'), '/', '%2F')) <= 112 AND "pipeline"."jobs"."job_key" = 'classify-' || "pipeline"."jobs"."video_id" || '-' || REPLACE(REPLACE(("pipeline"."jobs"."params" ->> 'classificationModel'), ':', '%3A'), '/', '%2F')) ELSE FALSE END);
--> statement-breakpoint
COMMENT ON TABLE "pipeline"."classification_revisions" IS '영상 분류 결과 리비전';
