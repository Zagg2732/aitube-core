-- discovery·pipeline 테이블 주석(Drizzle 스키마는 COMMENT ON TABLE을 생성하지 않으므로 커스텀 마이그레이션으로 관리)
COMMENT ON TABLE "discovery"."channel_candidates" IS '발굴 후보 채널 및 1차 판정';--> statement-breakpoint
COMMENT ON TABLE "discovery"."channel_videos" IS '후보 채널 최근 업로드 영상';--> statement-breakpoint
COMMENT ON TABLE "discovery"."runs" IS '채널 발굴 수집 실행 기록';--> statement-breakpoint
COMMENT ON TABLE "discovery"."human_labels" IS '관리자 채널 판정 이력';--> statement-breakpoint
COMMENT ON TABLE "pipeline"."workers" IS '등록 워커 인증 정보';--> statement-breakpoint
COMMENT ON TABLE "pipeline"."jobs" IS '전사·요약 잡 상태 원본';--> statement-breakpoint
COMMENT ON TABLE "pipeline"."dispatch_outbox" IS '잡 큐 발행 대기열';--> statement-breakpoint
COMMENT ON TABLE "pipeline"."pipeline_settings" IS '파이프라인 전역 설정';--> statement-breakpoint
COMMENT ON TABLE "pipeline"."transcript_revisions" IS '영상 전사 결과 리비전';--> statement-breakpoint
COMMENT ON TABLE "pipeline"."summary_revisions" IS '영상 요약 결과 리비전';--> statement-breakpoint
COMMENT ON TABLE "pipeline"."completion_receipts" IS '잡 세대별 완료 영수증';
