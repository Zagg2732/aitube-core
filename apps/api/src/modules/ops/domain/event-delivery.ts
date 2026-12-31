// 운영 이벤트 전달 규칙(순수 값): 소비자 이름, 임대 수명, claim 한 번의 최대 건수. 상태 전이는 repository/ops-event-delivery.repository.ts.

export type OpsConsumer = (typeof OPS_CONSUMERS)[number]

/** claim 응답의 이벤트 한 건. leaseToken 원문은 이 응답에서 한 번만 나간다 */
export interface ClaimedOpsEvent {
  id: number
  kind: string
  schemaVersion: number
  reportId: string
  periodStart: string
  periodEnd: string
  payload: unknown
  leaseToken: string
  leaseExpiresAt: string
  /** 몇 번째 전달인지(1부터). 2 이상이면 앞 전달이 ack되지 않았다(Slack에 이미 갔을 수 있음) */
  attempt: number
}

/** POST /ops/events/claim 응답. 낼 것이 없으면 events: [] */
export interface ClaimEventsResponse {
  events: ClaimedOpsEvent[]
}

/** POST /ops/events/:id/ack 응답. 같은 토큰으로 다시 보내면 같은 값 */
export interface AckEventResponse {
  id: number
  ackedAt: string
}

/** 이벤트를 받아 가는 소비자. 지금은 n8n 하나(토큰 하나가 이 소비자다) */
export const OPS_CONSUMERS = ['n8n'] as const
export const AUTOMATION_CONSUMER: OpsConsumer = 'n8n'

// biome-ignore-start lint/style/noMagicNumbers: 이름 상수 구간
/** 임대 수명. n8n 한 번(claim → 요약 조회 → Slack → ack)은 수 초라 넉넉하다. 지나면 다음 claim이 새 토큰으로 다시 준다 */
export const DELIVERY_LEASE_TTL_MS = 5 * 60_000
/** claim 본문 limit 기본값·상한 */
export const DEFAULT_CLAIM_LIMIT = 10
export const MAX_CLAIM_LIMIT = 50
// biome-ignore-end lint/style/noMagicNumbers: 이름 상수 구간 끝

/** 임대 토큰 원문 형식: 32바이트 난수의 base64url(43자) */
export const DELIVERY_LEASE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
