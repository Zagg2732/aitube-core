CREATE TABLE "ops"."event_deliveries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops"."event_deliveries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"event_id" bigint NOT NULL,
	"consumer" text NOT NULL,
	"lease_token_hash" text NOT NULL,
	"lease_expires_at" timestamp with time zone NOT NULL,
	"attempts" integer NOT NULL,
	"claimed_at" timestamp with time zone NOT NULL,
	"acked_at" timestamp with time zone,
	CONSTRAINT "event_deliveries_event_consumer_unique" UNIQUE("event_id","consumer"),
	CONSTRAINT "event_deliveries_consumer_check" CHECK ("ops"."event_deliveries"."consumer" IN ('n8n')),
	CONSTRAINT "event_deliveries_lease_token_hash_check" CHECK ("ops"."event_deliveries"."lease_token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "event_deliveries_attempts_check" CHECK ("ops"."event_deliveries"."attempts" >= 1),
	CONSTRAINT "event_deliveries_state_check" CHECK ("ops"."event_deliveries"."lease_expires_at" > "ops"."event_deliveries"."claimed_at" AND ("ops"."event_deliveries"."acked_at" IS NULL OR "ops"."event_deliveries"."acked_at" >= "ops"."event_deliveries"."claimed_at"))
);
--> statement-breakpoint
ALTER TABLE "ops"."event_deliveries" ADD CONSTRAINT "event_deliveries_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "ops"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- 테이블·열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON TABLE "ops"."event_deliveries" IS '소비자별 운영 이벤트 전달 상태. 소비자가 POST /ops/events/claim으로 임대하면 행을 넣거나(처음) 만료된 임대를 새 토큰으로 바꾸고(attempts+1), 보낸 뒤 ack하면 acked_at을 채운다. 이벤트 원장(ops.events)은 바꾸지 않는다.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."event_deliveries"."event_id" IS '전달할 이벤트(ops.events.id).';--> statement-breakpoint
COMMENT ON COLUMN "ops"."event_deliveries"."consumer" IS '받아 가는 소비자: n8n. 이벤트·소비자마다 한 행.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."event_deliveries"."lease_token_hash" IS '현재 임대 토큰의 SHA-256(hex). 원문은 claim 응답에서 한 번만 나가고 저장하지 않는다.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."event_deliveries"."lease_expires_at" IS '임대 만료 시각(claim + 5분). 지나도 ack하지 않았으면 다음 claim이 다시 준다.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."event_deliveries"."attempts" IS '전달 시도 수(claim 횟수, 1부터). 2 이상이면 앞 전달이 ack되지 않았다.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."event_deliveries"."claimed_at" IS '마지막 claim 시각(api 서버 시계).';--> statement-breakpoint
COMMENT ON COLUMN "ops"."event_deliveries"."acked_at" IS 'ack 시각. NULL이면 아직 전달이 끝나지 않았다.';
