CREATE SCHEMA "pipeline";
--> statement-breakpoint
CREATE TABLE "pipeline"."dispatch_outbox" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pipeline"."dispatch_outbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_key" text NOT NULL,
	"generation" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"relayed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pipeline"."jobs" (
	"job_key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"video_id" text NOT NULL,
	"params" jsonb NOT NULL,
	"state" text DEFAULT 'QUEUED' NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_job_key_check" CHECK (STRPOS("pipeline"."jobs"."job_key", ':') = 0),
	CONSTRAINT "jobs_kind_check" CHECK ("pipeline"."jobs"."kind" IN ('transcribe', 'summarize')),
	CONSTRAINT "jobs_video_id_check" CHECK ("pipeline"."jobs"."video_id" ~ '^[A-Za-z0-9_-]{11}$'),
	CONSTRAINT "jobs_state_check" CHECK ("pipeline"."jobs"."state" IN ('QUEUED')),
	CONSTRAINT "jobs_generation_check" CHECK ("pipeline"."jobs"."generation" >= 1),
	CONSTRAINT "jobs_attempt_check" CHECK ("pipeline"."jobs"."attempt" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pipeline"."dispatch_outbox" ADD CONSTRAINT "dispatch_outbox_job_key_jobs_job_key_fk" FOREIGN KEY ("job_key") REFERENCES "pipeline"."jobs"("job_key") ON DELETE no action ON UPDATE no action;