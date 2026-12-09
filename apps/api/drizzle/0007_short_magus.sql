CREATE TABLE "pipeline"."summary_revisions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pipeline"."summary_revisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_key" text NOT NULL,
	"generation" integer NOT NULL,
	"lease_epoch" integer NOT NULL,
	"video_id" text NOT NULL,
	"summary_model" text NOT NULL,
	"summary" jsonb NOT NULL,
	"digest" text NOT NULL,
	"worker_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "summary_revisions_job_generation_unique" UNIQUE("job_key","generation"),
	CONSTRAINT "summary_revisions_digest_check" CHECK ("pipeline"."summary_revisions"."digest" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ALTER COLUMN "revision_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD COLUMN "summary_revision_id" bigint;--> statement-breakpoint
ALTER TABLE "pipeline"."summary_revisions" ADD CONSTRAINT "summary_revisions_job_key_jobs_job_key_fk" FOREIGN KEY ("job_key") REFERENCES "pipeline"."jobs"("job_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."summary_revisions" ADD CONSTRAINT "summary_revisions_worker_id_workers_worker_id_fk" FOREIGN KEY ("worker_id") REFERENCES "pipeline"."workers"("worker_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "summary_revisions_video_id_idx" ON "pipeline"."summary_revisions" USING btree ("video_id");--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_summary_revision_id_summary_revisions_id_fk" FOREIGN KEY ("summary_revision_id") REFERENCES "pipeline"."summary_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_summary_revision_id_unique" UNIQUE("summary_revision_id");--> statement-breakpoint
ALTER TABLE "pipeline"."completion_receipts" ADD CONSTRAINT "completion_receipts_revision_xor_check" CHECK (("pipeline"."completion_receipts"."revision_id" IS NOT NULL) <> ("pipeline"."completion_receipts"."summary_revision_id" IS NOT NULL));