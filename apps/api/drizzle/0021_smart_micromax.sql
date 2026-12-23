CREATE TABLE "discovery"."periodic_collection_schedule" (
	"id" integer PRIMARY KEY NOT NULL,
	"last_slot_at" timestamp with time zone,
	CONSTRAINT "periodic_collection_schedule_singleton_check" CHECK ("discovery"."periodic_collection_schedule"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" DROP CONSTRAINT "channel_collections_reason_check";--> statement-breakpoint
ALTER TABLE "discovery"."channel_collections" ADD CONSTRAINT "channel_collections_reason_check" CHECK ("discovery"."channel_collections"."reason" IN ('approval_schedule', 'manual', 'scheduled'));--> statement-breakpoint
-- 테이블·열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON TABLE "discovery"."periodic_collection_schedule" IS '승인 채널 정기 수집(Asia/Seoul 하루 6회)의 마지막 회차를 기록해 같은 예정 시각을 여러 jobs 프로세스·재시작에 걸쳐 한 번만 돌리는 단일 행.';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_schedule"."id" IS '단일 행 식별자(1).';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."periodic_collection_schedule"."last_slot_at" IS '마지막으로 시작한 정기 수집 회차의 예정 시각. 아직 돌린 적 없으면 NULL.';--> statement-breakpoint
COMMENT ON COLUMN "discovery"."channel_collections"."reason" IS '수집을 부른 쪽: approval_schedule(승인 5분 예약), manual(관리자 수동 수집), scheduled(정기 수집)';--> statement-breakpoint
-- 정기 수집 회차 판정에 쓰는 단일 행.
INSERT INTO "discovery"."periodic_collection_schedule" ("id") VALUES (1) ON CONFLICT DO NOTHING;
