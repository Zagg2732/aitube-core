// 잡 실패 종료(fail) 계약: 영구 실패 kind·단계, 요청·응답·거절 형태. api 내부 API(/internal/jobs/:jobKey/fail)와 워커가 같은 스키마를 쓴다.
// 워커는 다시 실행해도 결과가 같은 실패(영구 실패)만 fail로 보내고, 그 밖의 실패는 미뤄 claim 시도 상한(api)에서 끝난다.
//
// 상태 코드별 워커 동작:
// - 200: 실패가 기록됐다(잡 FAILED, lease 정리). 같은 lease로 다시 보내도 같은 응답이 온다(멱등). BullMQ 잡을 ACK한다.
// - 409 lease-lost: lease를 잃었거나(epoch·토큰·소유자·만료·절대 기한) 이미 끝난 잡이다. 잡을 미룬다(다음 claim이 판정).
// - 404 not-found: 잡이 없다.
import { z } from 'zod'
import { LEASE_TOKEN_PATTERN } from './lease.js'
import { dispatchPayloadSchema } from './queue.js'

export type PermanentFailureKind = (typeof PERMANENT_FAILURE_KINDS)[number]
export type JobFailureKind = (typeof JOB_FAILURE_KINDS)[number]
export type JobFailureStage = (typeof JOB_FAILURE_STAGES)[number]
export type FailRejection = (typeof FAIL_REJECTIONS)[keyof typeof FAIL_REJECTIONS]
export type FailRequest = z.infer<typeof failRequestSchema>
export type FailReceipt = z.infer<typeof failReceiptSchema>
export type FailRejectionBody = z.infer<typeof failRejectionSchema>

/**
 * 영구 실패 kind: 다시 실행해도 같은 결과라 시도 상한을 기다리지 않고 바로 FAILED로 끝낸다.
 * video-unavailable·live-stream·invalid-input은 yt2script 실패 kind 그대로이고, unsupported-job은 워커 실행기가
 * 실행하지 않는 잡(지원하지 않는 모델)이다.
 */
export const PERMANENT_FAILURE_KINDS = [
  'video-unavailable',
  'live-stream',
  'invalid-input',
  'unsupported-job',
] as const

/** api가 claim 시도 상한에서 잡을 끝낼 때의 kind(워커는 보내지 않는다) */
export const ATTEMPTS_EXHAUSTED_FAILURE_KIND = 'attempts-exhausted'

/** api reconciler가 고아 잡을 세대 상한에서 더 올리지 않고 끝낼 때의 kind(워커는 보내지 않는다) */
export const ORPHAN_EXHAUSTED_FAILURE_KIND = 'orphan-exhausted'

/** jobs.failure_kind에 저장되는 값 전체 */
export const JOB_FAILURE_KINDS = [
  ...PERMANENT_FAILURE_KINDS,
  ATTEMPTS_EXHAUSTED_FAILURE_KIND,
  ORPHAN_EXHAUSTED_FAILURE_KIND,
] as const

/** 실패한 처리 단계(yt2script 단계 이름 그대로). 입력 검사·실행 전 거절은 단계가 없다(null) */
export const JOB_FAILURE_STAGES = [
  'check-model',
  'fetch-video-info',
  'download-audio',
  'convert-audio',
  'transcribe',
  'summarize',
  'save-result',
] as const

/** 거절 사유(응답 본문 reason). 세부 원인은 응답에 넣지 않고 서버 로그에만 남긴다 */
export const FAIL_REJECTIONS = {
  leaseLost: 'lease-lost',
  notFound: 'not-found',
} as const

/** 사유별 HTTP 상태 코드(complete의 같은 사유와 같다) */
export const FAIL_REJECTION_STATUS: Readonly<Record<FailRejection, number>> = {
  'lease-lost': 409,
  'not-found': 404,
}

const generationSchema = dispatchPayloadSchema.shape.generation
const leaseEpochSchema = z.number().int().min(1)
const failureStageSchema = z.enum(JOB_FAILURE_STAGES).nullable()

/** fail 요청 본문: claim에서 받은 세대·epoch·토큰과 영구 실패 kind·단계(오류 원문·도구 출력은 보내지 않는다) */
export const failRequestSchema = z.strictObject({
  generation: generationSchema,
  leaseEpoch: leaseEpochSchema,
  leaseToken: z.string().regex(LEASE_TOKEN_PATTERN, 'lease 토큰 형식이 아닙니다.'),
  kind: z.enum(PERMANENT_FAILURE_KINDS),
  stage: failureStageSchema,
})

/** 200 실패 기록 응답. 같은 lease의 재전송에도 같은 값이다 */
export const failReceiptSchema = z.strictObject({
  jobKey: dispatchPayloadSchema.shape.jobKey,
  generation: generationSchema,
  leaseEpoch: leaseEpochSchema,
  kind: z.enum(PERMANENT_FAILURE_KINDS),
  stage: failureStageSchema,
  /** 서버가 실패를 기록한 시각(ISO 8601 UTC) */
  failedAt: z.iso.datetime(),
})

/** 거절 응답 본문 */
export const failRejectionSchema = z.strictObject({
  reason: z.enum(FAIL_REJECTIONS),
})
