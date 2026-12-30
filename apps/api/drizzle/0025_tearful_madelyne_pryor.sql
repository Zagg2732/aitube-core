CREATE SCHEMA "ops";--> statement-breakpoint
CREATE TABLE "ops"."events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops"."events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"schema_version" integer NOT NULL,
	"report_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "events_report_id_unique" UNIQUE("report_id"),
	CONSTRAINT "events_kind_check" CHECK ("ops"."events"."kind" IN ('daily_summary.ready')),
	CONSTRAINT "events_schema_version_check" CHECK ("ops"."events"."schema_version" >= 1),
	CONSTRAINT "events_period_check" CHECK ("ops"."events"."period_end" > "ops"."events"."period_start")
);--> statement-breakpoint
-- 테이블·열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON TABLE "ops"."events" IS '운영 이벤트 원장. ROLE=jobs 실행기가 Asia/Seoul 09·21시 경계마다 직전 12시간 구간의 daily_summary.ready를 한 행 넣는다(report_id UNIQUE, 놓친 구간은 다음 확인에서 모두 따라잡음). payload는 식별자·구간만이고 요약 숫자는 읽는 쪽이 조회 때 계산한다.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."events"."kind" IS '이벤트 종류: daily_summary.ready(일일 요약 준비 알림)';--> statement-breakpoint
COMMENT ON COLUMN "ops"."events"."schema_version" IS 'payload 형식 판(1부터, 바꾸면 올린다).';--> statement-breakpoint
COMMENT ON COLUMN "ops"."events"."report_id" IS '구간에서 정해지는 안정 보고 ID(daily_summary:<구간 끝 Asia/Seoul 벽시계>+09:00). 같은 구간은 한 행.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."events"."period_start" IS '보고 구간 시작(포함).';--> statement-breakpoint
COMMENT ON COLUMN "ops"."events"."period_end" IS '보고 구간 끝(제외, 09·21시 경계).';--> statement-breakpoint
COMMENT ON COLUMN "ops"."events"."created_at" IS '원장에 넣은 시각(jobs 서버 시계). 따라잡은 구간은 구간 끝보다 늦다.';--> statement-breakpoint
COMMENT ON COLUMN "ops"."events"."payload" IS '소비자에게 넘길 값: reportId·periodStart·periodEnd(ISO 8601)만.';
