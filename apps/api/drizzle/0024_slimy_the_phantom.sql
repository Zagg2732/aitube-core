CREATE TABLE "discovery"."periodic_collection_rounds" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "discovery"."periodic_collection_rounds_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"slot_at" timestamp with time zone NOT NULL,
	"state" text NOT NULL,
	"claimed_at" timestamp with time zone,
	"planned_channel_count" integer,
	"finished_at" timestamp with time zone,
	"stop_reason" text,
	"collected_channel_count" integer,
	"failed_channel_count" integer,
	"skipped_channel_count" integer,
	"created_job_count" integer,
	"requeued_job_count" integer,
	"quota_units" integer,
	CONSTRAINT "periodic_collection_rounds_state_check" CHECK ("discovery"."periodic_collection_rounds"."state" IN ('claimed', 'finished', 'missed')),
	CONSTRAINT "periodic_collection_rounds_stop_reason_check" CHECK ("discovery"."periodic_collection_rounds"."stop_reason" IS NULL OR "discovery"."periodic_collection_rounds"."stop_reason" IN ('completed', 'quota_exceeded')),
	CONSTRAINT "periodic_collection_rounds_counts_check" CHECK ("discovery"."periodic_collection_rounds"."planned_channel_count" >= 0 AND "discovery"."periodic_collection_rounds"."collected_channel_count" >= 0
        AND "discovery"."periodic_collection_rounds"."failed_channel_count" >= 0 AND "discovery"."periodic_collection_rounds"."skipped_channel_count" >= 0
        AND "discovery"."periodic_collection_rounds"."created_job_count" >= 0 AND "discovery"."periodic_collection_rounds"."requeued_job_count" >= 0 AND "discovery"."periodic_collection_rounds"."quota_units" >= 0),
	CONSTRAINT "periodic_collection_rounds_state_fields_check" CHECK (("discovery"."periodic_collection_rounds"."state" = 'missed') = ("discovery"."periodic_collection_rounds"."claimed_at" IS NULL)
        AND ("discovery"."periodic_collection_rounds"."claimed_at" IS NULL) = ("discovery"."periodic_collection_rounds"."planned_channel_count" IS NULL)
        AND num_nonnulls("discovery"."periodic_collection_rounds"."finished_at", "discovery"."periodic_collection_rounds"."stop_reason", "discovery"."periodic_collection_rounds"."collected_channel_count",
          "discovery"."periodic_collection_rounds"."failed_channel_count", "discovery"."periodic_collection_rounds"."skipped_channel_count", "discovery"."periodic_collection_rounds"."created_job_count",
          "discovery"."periodic_collection_rounds"."requeued_job_count", "discovery"."periodic_collection_rounds"."quota_units") = CASE WHEN "discovery"."periodic_collection_rounds"."state" = 'finished' THEN 8 ELSE 0 END)
);
--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" ADD COLUMN "round_id" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "periodic_collection_rounds_slot_idx" ON "discovery"."periodic_collection_rounds" USING btree ("slot_at");--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" ADD CONSTRAINT "channel_collections_round_id_periodic_collection_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "discovery"."periodic_collection_rounds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_collections_round_idx" ON "discovery"."channel_collections" USING btree ("round_id");--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" ADD CONSTRAINT "channel_collections_round_check" CHECK ("discovery"."channel_collections"."round_id" IS NULL OR "discovery"."channel_collections"."reason" = 'scheduled');--> statement-breakpoint
-- 테이블·열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON TABLE "discovery"."periodic_collection_rounds" IS '승인 채널 정기 수집 회차(예정 시각마다 한 행). 실행기가 맡을 때 claimed로 넣고 끝나면 결과와 함께 finished로 바꾼다. 돌지 않고 지나간 예정 시각은 다음 회차를 맡을 때 missed로 넣는다. claimed로 남은 행은 맡은 뒤 프로세스가 죽은 회차다.';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."slot_at" IS '예정 시각(Asia/Seoul 0·9·12·15·18·21시 정각). 회차마다 한 행(UNIQUE).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."state" IS 'claimed(맡음: 진행 중 또는 맡은 뒤 중단), finished(끝남), missed(jobs가 꺼져 돌지 않음)';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."claimed_at" IS '회차를 맡은 시각(서버 시계). missed는 NULL.';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."planned_channel_count" IS '맡을 때 읽은 승인 채널 수. missed는 NULL.';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."finished_at" IS '회차가 끝난 시각(finished만).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."stop_reason" IS '종료 사유(finished만): completed(모든 채널을 봄), quota_exceeded(YouTube 할당량 초과로 남은 채널을 건너뜀)';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."collected_channel_count" IS '수집을 마친 채널 수(finished만).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."failed_channel_count" IS '수집이 실패한 채널 수(기록 DB 오류 포함, finished만).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."skipped_channel_count" IS '수집을 시작하지 않은 채널 수(승인 아님·진행 중·할당량 중단 뒤 남은 채널, finished만).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."created_job_count" IS '새로 만든 전사 잡 수(finished만).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."requeued_job_count" IS '다시 대기열에 넣은 전사 잡 수(finished만).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_rounds"."quota_units" IS '완료 채널 기준 추정 YouTube 쿼터(units, finished만).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."channel_collections"."round_id" IS '정기 수집 회차(reason scheduled만). 이 열이 생기기 전 행은 NULL.';--> statement-breakpoint
COMMENT ON TABLE "discovery"."periodic_collection_schedule" IS 'RPT-1a부터 미사용(회차는 periodic_collection_rounds). 배포 중 남은 옛 jobs 프로세스를 위해 남겨 두고 삭제는 백로그.';
