// api 내부 API(POST /internal/jobs/:jobKey/claim·heartbeat) 클라이언트. 응답을 워커가 다음에 할 일 단위의 결과로 돌려준다.
// 계약은 @aitube/job-contracts lease 스키마로 요청 본문과 응답을 모두 검증한다. 재시도하지 않는다(정책은 호출자, 16c).
// 토큰(워커 Bearer·lease 토큰) 원문은 로그·오류에 싣지 않는다. jobKey·상태 코드·사유만 싣는다.
import {
  type ClaimGranted,
  claimGrantedSchema,
  claimRequestSchema,
  dispatchPayloadSchema,
  type HeartbeatRequest,
  heartbeatRequestSchema,
  heartbeatResponseSchema,
  LEASE_REJECTIONS,
  type LeaseRejectionBody,
  leaseRejectionSchema,
} from '@aitube/job-contracts'
import { Inject, Injectable, Logger } from '@nestjs/common'
import type { WorkerConfig } from '../../../common/config/worker-config.js'
import { WORKER_CONFIG } from '../../../common/config/worker-config.module.js'

/** api에 닿지 못했거나 api가 잠시 응답할 수 없다(429·5xx). 잡을 보존하고 짧게 미룬다 */
export type JobApiUnavailable =
  | { outcome: 'unavailable'; cause: 'timeout' | 'network' }
  | { outcome: 'unavailable'; cause: 'status'; status: number }

/** 401: 워커 토큰이 없거나 폐기·미등록이다(설정·등록 문제라 재시도로 풀리지 않는다) */
export interface JobApiUnauthorized {
  outcome: 'unauthorized'
}

/** claim 결과 */
export type ClaimResult =
  /** 200: 실행한다. lease는 계약(claimGrantedSchema)으로 검증했고 요청한 jobKey·세대와 같다 */
  | { outcome: 'granted'; lease: ClaimGranted }
  /** 409: 세대가 바뀌었거나 잡이 끝났다. BullMQ 잡을 ACK해도 되는 유일한 결과 */
  | { outcome: 'superseded' }
  /** 423: 다른 lease가 유효하다. ACK하지 않고 retryAt(서버 시계, ISO 8601)까지 미룬다 */
  | { outcome: 'lease-active'; retryAt: string }
  /** 404: 잡이 없다 */
  | { outcome: 'not-found' }
  | JobApiUnauthorized
  | JobApiUnavailable

/** heartbeat 결과 */
export type HeartbeatResult =
  /** 200: lease가 leaseExpiresAt까지 늘었다(절대 기한 deadlineAt을 넘지 않는다) */
  | { outcome: 'extended'; leaseExpiresAt: string; deadlineAt: string }
  /** 409: lease를 잃었다. 즉시 실행을 멈춘다 */
  | { outcome: 'lease-lost' }
  /** 404: 잡이 없다 */
  | { outcome: 'not-found' }
  | JobApiUnauthorized
  | JobApiUnavailable

/**
 * 결과로 바꿀 수 없는 응답·입력: 2xx인데 계약과 다른 본문, 예상하지 않은 상태 코드(3xx·400 등), 계약과 다른 요청.
 * 조용히 재시도하면 안 되는 문제라 unavailable로 숨기지 않고 던진다. 메시지에는 동작·jobKey·상태 코드·사유만 있다.
 */
export class JobApiError extends Error {
  override readonly name = 'JobApiError'
}

type Operation = 'claim' | 'heartbeat'

/** api 응답 하나(본문까지 시간 상한 안에서 다 읽은 것) */
interface ApiResponse {
  status: number
  /** JSON으로 해석한 본문. 해석할 수 없으면 undefined */
  body: unknown
}

/** 결과 판정에 본문을 쓰는 상태 코드(나머지는 본문을 읽지 않고 버린다) */
const BODY_STATUSES = new Set([200, 404, 409, 423])

const jobKeySchema = dispatchPayloadSchema.shape.jobKey

/** 계약 위반 위치(경로·코드만, 값 없음) */
type ParseIssues = { path: PropertyKey[]; code: string }[]
const issueSummary = (issues: ParseIssues) =>
  issues
    .slice(0, 5)
    .map((issue) => `${issue.path.map(String).join('.') || '(루트)'}:${issue.code}`)
    .join(', ')

/**
 * 워커 → api lease 클라이언트. Node 내장 fetch만 쓰고 요청마다 AbortSignal.timeout(WORKER_API_TIMEOUT_MS)을 건다.
 * 리다이렉트는 따라가지 않는다(Bearer 토큰이 다른 곳으로 가지 않게, 3xx는 예상 밖 상태로 오류).
 */
@Injectable()
export class JobApiClient {
  readonly #logger = new Logger('JobApi')

  constructor(@Inject(WORKER_CONFIG) private readonly config: WorkerConfig) {}

  /** 실행 권한(lease) 받기: BullMQ 잡이 가리키는 jobKey·세대 */
  async claim(jobKey: string, generation: number): Promise<ClaimResult> {
    const body = this.#requestBody('claim', jobKey, claimRequestSchema.safeParse({ generation }))
    const response = await this.#post('claim', jobKey, body)
    if ('outcome' in response) return response
    if (response.status === 200) {
      const parsed = claimGrantedSchema.safeParse(response.body)
      if (!parsed.success) throw this.#contractError('claim', jobKey, response.status)
      // 다른 잡·세대의 lease를 실행하면 안 된다
      if (parsed.data.jobKey !== jobKey || parsed.data.generation !== generation) {
        throw new JobApiError(`claim 응답의 jobKey·세대가 요청과 다릅니다: job=${jobKey}, 상태 200`)
      }
      return { outcome: 'granted', lease: parsed.data }
    }
    const rejection = this.#rejection('claim', jobKey, response)
    switch (rejection.reason) {
      case LEASE_REJECTIONS.superseded:
        return { outcome: 'superseded' }
      case LEASE_REJECTIONS.leaseActive:
        return { outcome: 'lease-active', retryAt: rejection.retryAt }
      case LEASE_REJECTIONS.notFound:
        return { outcome: 'not-found' }
      default:
        throw this.#contractError('claim', jobKey, response.status, rejection.reason)
    }
  }

  /** lease 연장: claim에서 받은 세대·epoch·lease 토큰 */
  async heartbeat(jobKey: string, lease: HeartbeatRequest): Promise<HeartbeatResult> {
    const body = this.#requestBody(
      'heartbeat',
      jobKey,
      heartbeatRequestSchema.safeParse({
        generation: lease.generation,
        leaseEpoch: lease.leaseEpoch,
        leaseToken: lease.leaseToken,
      }),
    )
    const response = await this.#post('heartbeat', jobKey, body)
    if ('outcome' in response) return response
    if (response.status === 200) {
      const parsed = heartbeatResponseSchema.safeParse(response.body)
      if (!parsed.success) throw this.#contractError('heartbeat', jobKey, response.status)
      return { outcome: 'extended', ...parsed.data }
    }
    const rejection = this.#rejection('heartbeat', jobKey, response)
    switch (rejection.reason) {
      case LEASE_REJECTIONS.leaseLost:
        return { outcome: 'lease-lost' }
      case LEASE_REJECTIONS.notFound:
        return { outcome: 'not-found' }
      default:
        throw this.#contractError('heartbeat', jobKey, response.status, rejection.reason)
    }
  }

  /** jobKey와 요청 본문이 계약을 따르는지 보내기 전에 확인한다(어기면 요청하지 않고 오류) */
  #requestBody<T>(
    operation: Operation,
    jobKey: string,
    parsed: { success: true; data: T } | { success: false; error: { issues: ParseIssues } },
  ): T {
    if (!jobKeySchema.safeParse(jobKey).success) {
      throw new JobApiError(`${operation} 요청의 jobKey가 계약 형식이 아닙니다.`)
    }
    if (!parsed.success) {
      throw new JobApiError(
        `${operation} 요청 본문이 계약과 다릅니다: job=${jobKey}, ${issueSummary(parsed.error.issues)}`,
      )
    }
    return parsed.data
  }

  /**
   * POST 하나. 401·429·5xx·네트워크 오류·시간 초과는 결과로, 결과 판정에 쓰는 상태(200·404·409·423)는 본문과 함께 돌려주고,
   * 그 밖의 상태 코드는 오류로 던진다. 네트워크·시간 초과로 바꾸는 단계는 fetch 자체와 본문 읽기뿐이다.
   * 상태 코드를 확인한 뒤의 본문 정리(취소) 실패는 판정을 바꾸지 않는다.
   */
  async #post(
    operation: Operation,
    jobKey: string,
    body: unknown,
  ): Promise<ApiResponse | JobApiUnauthorized | JobApiUnavailable> {
    const signal = AbortSignal.timeout(this.config.api.timeoutMs)
    let response: Response
    try {
      response = await fetch(this.#url(operation, jobKey), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.api.token}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal,
      })
    } catch {
      return this.#unreachable(operation, jobKey, signal)
    }
    const { status } = response
    if (status === 401) {
      await discardBody(response)
      this.#logger.warn(`${operation} 인증 거절(401): job=${jobKey}. 워커 토큰 등록을 확인하세요.`)
      return { outcome: 'unauthorized' }
    }
    if (status === 429 || status >= 500) {
      await discardBody(response)
      this.#logger.warn(`${operation} api 응답 불가(${status}): job=${jobKey}`)
      return { outcome: 'unavailable', cause: 'status', status }
    }
    if (!BODY_STATUSES.has(status)) {
      await discardBody(response)
      throw new JobApiError(`${operation} 예상하지 않은 상태 코드: job=${jobKey}, 상태 ${status}`)
    }
    // 본문도 같은 시간 상한 안에서 읽는다(읽다가 끊기거나 시간이 지나면 unavailable)
    let text: string
    try {
      text = await response.text()
    } catch {
      return this.#unreachable(operation, jobKey, signal)
    }
    return { status, body: parseJson(text) }
  }

  /** fetch·본문 읽기 실패: 원본 예외(주소·소켓 정보)는 싣지 않는다 */
  #unreachable(operation: Operation, jobKey: string, signal: AbortSignal): JobApiUnavailable {
    const cause = signal.aborted ? 'timeout' : 'network'
    this.#logger.warn(`${operation} api에 닿지 못함(${cause}): job=${jobKey}`)
    return { outcome: 'unavailable', cause }
  }

  /** 404·409·423 본문을 계약의 거절 형태로 읽고, 사유가 상태 코드와 맞는지 확인한다 */
  #rejection(operation: Operation, jobKey: string, response: ApiResponse): LeaseRejectionBody {
    const parsed = leaseRejectionSchema.safeParse(response.body)
    if (!parsed.success) throw this.#contractError(operation, jobKey, response.status)
    const expected: Record<number, readonly LeaseRejectionBody['reason'][]> = {
      404: [LEASE_REJECTIONS.notFound],
      409: operation === 'claim' ? [LEASE_REJECTIONS.superseded] : [LEASE_REJECTIONS.leaseLost],
      423: operation === 'claim' ? [LEASE_REJECTIONS.leaseActive] : [],
    }
    if (!(expected[response.status] ?? []).includes(parsed.data.reason)) {
      throw this.#contractError(operation, jobKey, response.status, parsed.data.reason)
    }
    return parsed.data
  }

  #contractError(operation: Operation, jobKey: string, status: number, reason?: string) {
    const detail = reason === undefined ? '' : `, 사유 ${reason}`
    return new JobApiError(
      `${operation} 응답이 계약과 다릅니다: job=${jobKey}, 상태 ${status}${detail}`,
    )
  }

  /** <AITUBE_API_URL>/internal/jobs/<jobKey>/<동작>. 기준 URL의 경로 접두사는 유지한다 */
  #url(operation: Operation, jobKey: string): URL {
    const base = new URL(this.config.api.url)
    if (!base.pathname.endsWith('/')) base.pathname = `${base.pathname}/`
    return new URL(`internal/jobs/${encodeURIComponent(jobKey)}/${operation}`, base)
  }
}

/**
 * 판정에 쓰지 않는 본문을 버려 연결을 정리한다. 이미 상태 코드로 판정했으므로 취소 실패(끊긴 스트림 등)는 무시한다.
 */
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // 정리 실패는 판정과 무관하다
  }
}

/** JSON 본문 해석. 해석할 수 없으면 undefined(호출자가 계약 위반으로 판정한다) */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
