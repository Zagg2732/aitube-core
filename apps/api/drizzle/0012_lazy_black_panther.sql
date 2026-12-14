ALTER TABLE "pipeline"."transcript_revisions" ADD COLUMN "repetition" jsonb;--> statement-breakpoint
-- 열 주석(Drizzle 스키마는 COMMENT를 생성하지 않는다)
COMMENT ON COLUMN "pipeline"."transcript_revisions"."repetition" IS '감지한 전사 반복 구간(정상 전사는 NULL, 값이 있으면 요약 잡을 만들지 않음)';
