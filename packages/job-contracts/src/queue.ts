// BullMQ 큐 계약: 큐 이름, 잡 페이로드(식별자만), jobId 규칙. api relay(발행)와 워커(수신)·reconciler(조회)가 같은 값을 쓴다.
import { z } from 'zod'

export type QueueName = (typeof QUEUE_NAMES)[number]
export type DispatchPayload = z.infer<typeof dispatchPayloadSchema>

/**
 * 큐는 `fresh` 하나다(워커 1대). 능력별 레인(std·hictx)·backfill·classify는 두지 않는다:
 * 레인을 나누는 기준은 장비 종류가 아니라 장비별 실측 max_ctx이고, 아직 실측 전이다.
 */
export const FRESH_QUEUE = 'fresh'
export const QUEUE_NAMES = [FRESH_QUEUE] as const

/** BullMQ 잡 이름. 잡 종류는 Postgres jobs 행에 있으므로 이름으로 구분하지 않는다 */
export const DISPATCH_JOB_NAME = 'dispatch'

/** job_key 최대 길이(BullMQ jobId에 세대 접미사를 붙여도 짧게 유지) */
export const JOB_KEY_MAX_LENGTH = 200

/** BullMQ jobId 규칙상 콜론이 없고 공백도 없다 */
const JOB_KEY_PATTERN = /^[^:\s]+$/

/**
 * BullMQ 잡 페이로드: Postgres 잡을 가리키는 식별자만 둔다(업무 데이터·파라미터 금지, 워커가 DB에서 읽는다).
 * strict라 다른 필드가 있으면 거절한다. job_key에는 BullMQ jobId 규칙상 콜론이 없다.
 */
export const dispatchPayloadSchema = z.strictObject({
  jobKey: z
    .string()
    .min(1)
    .max(JOB_KEY_MAX_LENGTH)
    .regex(JOB_KEY_PATTERN, 'job_key에는 콜론·공백이 없어야 합니다.'),
  generation: z.number().int().min(1),
})

/**
 * BullMQ jobId: `<job_key>-g<generation>`(콜론 없음). 같은 잡·같은 세대의 재발행은 같은 jobId라 BullMQ가 중복을 흡수하고,
 * 세대가 바뀐 재실행은 다른 jobId라 새 잡이 된다.
 */
export function dispatchJobId(payload: DispatchPayload): string {
  return `${payload.jobKey}-g${payload.generation}`
}
