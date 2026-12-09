CREATE TABLE "pipeline"."workers" (
	"worker_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "workers_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "workers_worker_id_check" CHECK ("pipeline"."workers"."worker_id" ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
	CONSTRAINT "workers_token_hash_check" CHECK ("pipeline"."workers"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "workers_revoked_check" CHECK ("pipeline"."workers"."enabled" = ("pipeline"."workers"."revoked_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" DROP CONSTRAINT "jobs_state_check";--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD COLUMN "lease_epoch" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD COLUMN "lease_token_hash" text;--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD COLUMN "lease_owner" text;--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD COLUMN "deadline_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_lease_owner_workers_worker_id_fk" FOREIGN KEY ("lease_owner") REFERENCES "pipeline"."workers"("worker_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_lease_epoch_check" CHECK ("pipeline"."jobs"."lease_epoch" >= 0);--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_lease_token_hash_check" CHECK ("pipeline"."jobs"."lease_token_hash" IS NULL OR "pipeline"."jobs"."lease_token_hash" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_running_lease_check" CHECK ("pipeline"."jobs"."state" <> 'RUNNING' OR ("pipeline"."jobs"."lease_token_hash" IS NOT NULL AND "pipeline"."jobs"."lease_owner" IS NOT NULL AND "pipeline"."jobs"."lease_expires_at" IS NOT NULL AND "pipeline"."jobs"."deadline_at" IS NOT NULL AND "pipeline"."jobs"."claimed_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "pipeline"."jobs" ADD CONSTRAINT "jobs_state_check" CHECK ("pipeline"."jobs"."state" IN ('QUEUED', 'RUNNING'));