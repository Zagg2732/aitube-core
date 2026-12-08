CREATE TABLE "discovery"."human_labels" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "discovery"."human_labels_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"channel_id" text NOT NULL,
	"status" text NOT NULL,
	"reason_code" text,
	"reason_text" text,
	"reviewed_by" text NOT NULL,
	"request_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "human_labels_status_check" CHECK ("discovery"."human_labels"."status" in ('approved', 'on_hold', 'rejected')),
	CONSTRAINT "human_labels_reason_code_check" CHECK ("discovery"."human_labels"."reason_code" is null or "discovery"."human_labels"."reason_code" in ('TOPIC_FIT', 'NEEDS_MORE_CHECK', 'TOPIC_MISMATCH')),
	CONSTRAINT "human_labels_reason_check" CHECK (("discovery"."human_labels"."reason_code" is not null or "discovery"."human_labels"."reason_text" is not null)
        and ("discovery"."human_labels"."reason_text" is null or btrim("discovery"."human_labels"."reason_text") <> '')
        and ("discovery"."human_labels"."reason_code" is null or (status = 'approved' and reason_code in ('TOPIC_FIT')) or (status = 'on_hold' and reason_code in ('NEEDS_MORE_CHECK')) or (status = 'rejected' and reason_code in ('TOPIC_MISMATCH'))))
);
--> statement-breakpoint
ALTER TABLE "discovery"."human_labels" ADD CONSTRAINT "human_labels_channel_id_channel_candidates_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "discovery"."channel_candidates"("channel_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "human_labels_request_key_idx" ON "discovery"."human_labels" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "human_labels_channel_latest_idx" ON "discovery"."human_labels" USING btree ("channel_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);