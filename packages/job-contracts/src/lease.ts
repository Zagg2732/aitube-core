// 워커 lease 계약(claim·heartbeat): api 내부 API(/internal/jobs/:jobKey/…)와 워커(16)가 같은 스키마로 요청·응답을 검증한다.
// 판정 시각은 항상 서버(api) 시계다. 워커는 자기 시계로 만료를 판단하지 않고 응답의 시각과 상태 코드만 따른다.
//
// 상태 코드별 워커 동작:
// - 200 granted: 실행한다. leaseToken은 이 응답에서 한 번만 온다(서버는 해시만 저장).
// - 409 superseded(claim): 세대가 바뀌었거나 잡이 끝났다. BullMQ 잡을 ACK한다.
// - 410 failed(claim): 잡이 실패로 끝났다(이번 claim이 시도 상한에 닿아 FAILED로 바꿨거나 이미 FAILED). BullMQ 잡을 ACK한다.
//   다시 돌리려면 운영자가 새 세대로 재시도한다(api CLI jobs:retry).
// - 423 lease-active(claim): 다른 lease가 유효하다. ACK하지 않고 retryAt까지 미룬다(attempt 미소비).
// - 404 not-found(claim·heartbeat): 잡이 없다.
// - 409 lease-lost(heartbeat): lease를 잃었다. 즉시 실행을 멈춘다(어떤 조건이 틀렸는지는 응답에 없다).
// - 401: 워커 토큰이 없거나 폐기·미등록이다.
//
// heartbeat 권장 간격: lease TTL의 1/3(기본 TTL 60초 → 20초). 한 번 놓쳐도 다음 heartbeat가 만료 전에 도착한다.
// lease는 절대 기한(deadlineAt)을 넘겨 연장되지 않는다: leaseExpiresAt = MIN(now + TTL, deadlineAt).
import { z } from 'zod'
import { classifyJobInputSchema } from './classification.js'
import {
  classifyJobParamsSchema,
  summarizeJobParamsSchema,
  transcribeJobParamsSchema,
  VIDEO_ID_PATTERN,
} from './job.js'
import { dispatchPayloadSchema } from './queue.js'
import { transcriptSegmentSchema } from './transcript.js'

export type LeaseRejection = (typeof LEASE_REJECTIONS)[keyof typeof LEASE_REJECTIONS]
export type ClaimRequest = z.infer<typeof claimRequestSchema>
export type ClaimGranted = z.infer<typeof claimGrantedSchema>
export type SummarizeJobInput = z.infer<typeof summarizeJobInputSchema>
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>
export type LeaseRejectionBody = z.infer<typeof leaseRejectionSchema>

/** lease 토큰: 32바이트 난수의 base64url(패딩 없음, 43자) */
export const LEASE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/**
 * 워커 토큰: 32바이트 난수의 base64url(패딩 없음, 43자). api `worker:register`가 발급하고(해시만 저장),
 * 워커는 `Authorization: Bearer <토큰>`으로 보낸다. api WorkerAuthGuard와 워커 설정이 같은 상수로 검사한다.
 */
export const WORKER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** heartbeat 권장 간격 = TTL / 3 */
export const HEARTBEAT_INTERVAL_DIVISOR = 3

/** 거절 사유(응답 본문 reason). 세부 원인은 응답에 넣지 않고 서버 로그에만 남긴다 */
export const LEASE_REJECTIONS = {
  superseded: 'superseded',
  leaseActive: 'lease-active',
  leaseLost: 'lease-lost',
  notFound: 'not-found',
  failed: 'failed',
} as const

/**
 * 사유별 HTTP 상태 코드. failed는 410(Gone): 잡이 끝났다는 점은 superseded(409)와 같지만, 운영자가 재시도할 때까지
 * 이 잡을 다시 실행할 수 없다는 뜻이라 상태 코드로도 구분한다(워커는 사유와 상태 코드가 맞는지 확인한다)
 */
export const LEASE_REJECTION_STATUS: Readonly<Record<LeaseRejection, number>> = {
  superseded: 409,
  'lease-active': 423,
  'lease-lost': 409,
  'not-found': 404,
  failed: 410,
}

const generationSchema = dispatchPayloadSchema.shape.generation
const leaseEpochSchema = z.number().int().min(1)
const leaseTokenSchema = z.string().regex(LEASE_TOKEN_PATTERN, 'lease 토큰 형식이 아닙니다.')
const instantSchema = z.iso.datetime()

/** claim 요청 본문: BullMQ 잡이 가리키는 세대 */
export const claimRequestSchema = z.strictObject({ generation: generationSchema })

const grantedBase = {
  jobKey: dispatchPayloadSchema.shape.jobKey,
  generation: generationSchema,
  leaseEpoch: leaseEpochSchema,
  leaseToken: leaseTokenSchema,
  /** heartbeat로 연장되는 만료 시각(ISO 8601 UTC) */
  leaseExpiresAt: instantSchema,
  /** claim 때 정한 절대 기한(연장 불가) */
  deadlineAt: instantSchema,
  videoId: z.string().regex(VIDEO_ID_PATTERN),
}

/**
 * summarize 잡의 실행 입력: 영상 제목(없으면 빈 문자열)과 전사 리비전의 세그먼트(초 단위, 전사 결과 계약의 세그먼트).
 * 워커는 DB를 읽지 않으므로 api가 claim 응답에 싣는다
 */
export const summarizeJobInputSchema = z.strictObject({
  title: z.string(),
  segments: z.array(transcriptSegmentSchema),
})

/** 200 granted 응답: 잡 종류별 파라미터(요약·분류는 실행 입력까지)를 함께 준다(워커는 DB를 읽지 않는다) */
export const claimGrantedSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...grantedBase,
    kind: z.literal('transcribe'),
    params: transcribeJobParamsSchema,
  }),
  z.strictObject({
    ...grantedBase,
    kind: z.literal('summarize'),
    params: summarizeJobParamsSchema,
    input: summarizeJobInputSchema,
  }),
  z.strictObject({
    ...grantedBase,
    kind: z.literal('classify'),
    params: classifyJobParamsSchema,
    input: classifyJobInputSchema,
  }),
])

/** heartbeat 요청 본문: claim에서 받은 세대·epoch·토큰 */
export const heartbeatRequestSchema = z.strictObject({
  generation: generationSchema,
  leaseEpoch: leaseEpochSchema,
  leaseToken: leaseTokenSchema,
})

/** heartbeat 200 응답 */
export const heartbeatResponseSchema = z.strictObject({
  leaseExpiresAt: instantSchema,
  deadlineAt: instantSchema,
})

/** 거절 응답 본문. retryAt은 423 lease-active에만 있다 */
export const leaseRejectionSchema = z.discriminatedUnion('reason', [
  z.strictObject({ reason: z.literal(LEASE_REJECTIONS.superseded) }),
  z.strictObject({ reason: z.literal(LEASE_REJECTIONS.leaseActive), retryAt: instantSchema }),
  z.strictObject({ reason: z.literal(LEASE_REJECTIONS.leaseLost) }),
  z.strictObject({ reason: z.literal(LEASE_REJECTIONS.notFound) }),
  z.strictObject({ reason: z.literal(LEASE_REJECTIONS.failed) }),
])
