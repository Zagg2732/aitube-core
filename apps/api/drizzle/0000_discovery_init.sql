CREATE SCHEMA "discovery";
--> statement-breakpoint
CREATE TABLE "discovery"."channel_candidates" (
	"channel_id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"custom_url" text,
	"thumbnail_url" text,
	"description" text NOT NULL,
	"published_at" timestamp with time zone,
	"country" text,
	"default_language" text,
	"subscriber_count" bigint,
	"hidden_subscriber_count" boolean NOT NULL,
	"video_count" integer,
	"view_count" bigint,
	"uploads_playlist_id" text,
	"decision" text NOT NULL,
	"reasons" jsonb NOT NULL,
	"signals" jsonb NOT NULL,
	"rule_version" text NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_candidates_decision_check" CHECK ("discovery"."channel_candidates"."decision" in ('pass', 'review', 'reject'))
);
--> statement-breakpoint
CREATE TABLE "discovery"."channel_videos" (
	"video_id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"published_at" timestamp with time zone,
	"thumbnail_url" text,
	"last_fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "discovery"."channel_videos" ADD CONSTRAINT "channel_videos_channel_id_channel_candidates_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "discovery"."channel_candidates"("channel_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_videos_channel_published_idx" ON "discovery"."channel_videos" USING btree ("channel_id","published_at" DESC NULLS LAST);