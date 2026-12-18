// 잡 완료(complete) 계약: 결과 digest 공용 함수, 요청·영수증·거절 형태. api 내부 API(/internal/jobs/:jobKey/complete)와
// 워커(16)가 같은 함수·스키마를 쓴다.
//
// digest = SHA-256(hex) of canonicalJson(result). 워커는 보낼 result 객체로 계산하고, 서버는 받은 result로 다시 계산해 비교한다.
// canonicalJson은 객체 키를 정렬한(UTF-16 코드 단위 순) 공백 없는 JSON이다. 배열 순서·문자열 내용은 그대로 둔다(유니코드 정규화 없음).
//
// 상태 코드별 워커 동작:
// - 200: 완료 영수증. 커밋 뒤 응답을 잃어 같은 세대·epoch·토큰·digest로 다시 보내도 같은 영수증이 온다(멱등). BullMQ 잡을 ACK한다.
// - 409 lease-lost: lease를 잃었거나(epoch·토큰·소유자·만료·절대 기한) 이미 다른 lease로 끝난 잡이다. 결과를 버린다.
// - 409 digest-mismatch: 같은 lease로 이미 다른 결과가 완료됐다(서버는 기존 결과를 유지). 결과를 버린다.
// - 422 digest-invalid: 요청 digest가 result와 맞지 않는다(변조·전송 오류). 상태는 그대로다.
// - 400: result가 잡 종류의 결과 계약을 어긴다. 상태는 그대로다.
// - 404 not-found: 잡이 없다.
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { classificationResultSchema } from './classification.js'
import type { JobKind } from './job.js'
import { LEASE_TOKEN_PATTERN } from './lease.js'
import { dispatchPayloadSchema } from './queue.js'
import { summaryResultSchema } from './summary.js'
import { transcriptResultSchema } from './transcript.js'

export type CompleteRejection = (typeof COMPLETE_REJECTIONS)[keyof typeof COMPLETE_REJECTIONS]
export type CompleteRequest = z.infer<typeof completeRequestSchema>
export type CompleteReceipt = z.infer<typeof completeReceiptSchema>
export type CompleteRejectionBody = z.infer<typeof completeRejectionSchema>

/** 결과 digest: SHA-256 hex 64자 */
export const DIGEST_PATTERN = /^[0-9a-f]{64}$/

/** complete 본문 최대 크기(이 경로만, 다른 경로는 전역 기본 한도) */
// biome-ignore lint/style/noMagicNumbers: 이름 상수의 단위 계산(code-style 3.7 준수)
export const COMPLETE_BODY_LIMIT_BYTES = 16 * 1024 * 1024

/** 거절 사유(응답 본문 reason). 세부 원인은 응답에 넣지 않고 서버 로그에만 남긴다 */
export const COMPLETE_REJECTIONS = {
  leaseLost: 'lease-lost',
  digestMismatch: 'digest-mismatch',
  digestInvalid: 'digest-invalid',
  notFound: 'not-found',
} as const

/** 사유별 HTTP 상태 코드 */
export const COMPLETE_REJECTION_STATUS: Readonly<Record<CompleteRejection, number>> = {
  'lease-lost': 409,
  'digest-mismatch': 409,
  'digest-invalid': 422,
  'not-found': 404,
}

const generationSchema = dispatchPayloadSchema.shape.generation
const leaseEpochSchema = z.number().int().min(1)
const digestSchema = z.string().regex(DIGEST_PATTERN, 'digest는 SHA-256 hex 64자여야 합니다.')

/** 서버가 잡 종류를 확인한 뒤 사용하는 결과 검증 계약. */
export const jobResultSchemas = {
  transcribe: transcriptResultSchema,
  summarize: summaryResultSchema,
  classify: classificationResultSchema,
} satisfies Record<JobKind, z.ZodType>

/**
 * complete 요청 본문: claim에서 받은 세대·epoch·토큰, result의 digest, result(잡 종류의 결과 계약 형태).
 * result의 종류별 검증은 서버가 잡 종류를 확인한 뒤 jobResultSchemas의 해당 스키마로 한다.
 */
export const completeRequestSchema = z.strictObject({
  generation: generationSchema,
  leaseEpoch: leaseEpochSchema,
  leaseToken: z.string().regex(LEASE_TOKEN_PATTERN, 'lease 토큰 형식이 아닙니다.'),
  digest: digestSchema,
  result: z.record(z.string(), z.unknown()),
})

/** 200 완료 영수증. 재전송에도 같은 값이다 */
export const completeReceiptSchema = z.strictObject({
  jobKey: dispatchPayloadSchema.shape.jobKey,
  generation: generationSchema,
  leaseEpoch: leaseEpochSchema,
  digest: digestSchema,
  /** 저장된 결과 리비전 ID */
  revisionId: z.number().int().min(1),
  /** 서버가 완료를 기록한 시각(ISO 8601 UTC) */
  completedAt: z.iso.datetime(),
})

/** 거절 응답 본문 */
export const completeRejectionSchema = z.strictObject({
  reason: z.enum(COMPLETE_REJECTIONS),
})

/** 결과 객체의 digest: SHA-256(UTF-8 canonicalJson) hex */
export function resultDigest(result: unknown): string {
  return createHash('sha256').update(canonicalJson(result), 'utf8').digest('hex')
}

/**
 * 키를 정렬한 정규 JSON 문자열. 유한수가 아닌 수는 JSON.stringify처럼 null이 된다(워커는 JSON 본문만 보내므로 생기지 않는다).
 * undefined·함수·bigint·심볼은 JSON 값이 아니므로 TypeError를 던진다.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'boolean':
    case 'number':
    case 'string':
      return JSON.stringify(value)
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
      const record = value as Record<string, unknown>
      const entries = Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      return `{${entries.join(',')}}`
    }
    default:
      throw new TypeError(`JSON 값이 아닙니다(${typeof value}).`)
  }
}
