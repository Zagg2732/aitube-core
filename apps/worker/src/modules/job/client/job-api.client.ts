// api 내부 API(POST /internal/jobs/:jobKey/claim·heartbeat·complete·fail) 클라이언트. 계약·결과 규칙은
// docs/standards/backend-structure.md §12에 있다. 토큰(워커 Bearer·lease 토큰) 원문은 로그·오류에 싣지 않는다.
import {
  type ClaimGranted,
  COMPLETE_REJECTION_STATUS,
  type CompleteReceipt,
  type CompleteRejection,
  type CompleteRequest,
  claimGrantedSchema,
  completeReceiptSchema,
  completeRejectionSchema,
  FAIL_REJECTION_STATUS,
  type FailReceipt,
  type FailRejection,
  type FailRequest,
  failReceiptSchema,
  failRejectionSchema,
  type HeartbeatRequest,
  heartbeatResponseSchema,
  LEASE_REJECTION_STATUS,
  LEASE_REJECTIONS,
  type LeaseRejectionBody,
  leaseRejectionSchema,
} from '@aitube/job-contracts'
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common'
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
  /** 실행한다. lease는 요청한 jobKey·세대와 같다 */
  | { outcome: 'granted'; lease: ClaimGranted }
  /** 세대가 바뀌었거나 잡이 끝났다. BullMQ 잡을 ACK한다 */
  | { outcome: 'superseded' }
  /** 잡이 실패로 끝났다(시도 상한 도달 또는 이미 FAILED). BullMQ 잡을 ACK한다 */
  | { outcome: 'failed' }
  /** 다른 lease가 유효하다. ACK하지 않고 retryAt(서버 시계)까지 미룬다 */
  | { outcome: 'lease-active'; retryAt: string }
  | { outcome: 'not-found' }
  | JobApiUnauthorized
  | JobApiUnavailable

/** heartbeat 결과 */
export type HeartbeatResult =
  /** lease가 leaseExpiresAt까지 늘었다(절대 기한 deadlineAt을 넘지 않는다) */
  | { outcome: 'extended'; leaseExpiresAt: string; deadlineAt: string }
  /** lease를 잃었다. 즉시 실행을 멈춘다 */
  | { outcome: 'lease-lost' }
  | { outcome: 'not-found' }
  | JobApiUnauthorized
  | JobApiUnavailable

/** complete 결과 */
export type CompleteResult =
  /** 완료가 기록됐다. BullMQ 잡을 ACK한다 */
  | { outcome: 'completed'; receipt: CompleteReceipt }
  /** 계약의 거절 사유(lease-lost·digest-mismatch·digest-invalid·not-found) */
  | { outcome: 'rejected'; reason: CompleteRejection }
  | JobApiUnauthorized
  | JobApiUnavailable

/** fail 결과 */
export type FailResult =
  /** 실패가 기록됐다(잡 FAILED). BullMQ 잡을 ACK한다 */
  | { outcome: 'recorded'; receipt: FailReceipt }
  /** 계약의 거절 사유(lease-lost·not-found) */
  | { outcome: 'rejected'; reason: FailRejection }
  | JobApiUnauthorized
  | JobApiUnavailable

type Operation = 'claim' | 'heartbeat' | 'complete' | 'fail'

/** 결과 판정에 본문을 쓰는 api 응답(본문까지 시간 상한 안에서 다 읽은 것) */
interface ApiResponse {
  status: number
  /** JSON으로 해석한 본문. 해석할 수 없으면 undefined */
  body: unknown
}

type PostResult = ApiResponse | JobApiUnauthorized | JobApiUnavailable

/** 결과 판정에 본문을 쓰는 상태 코드(나머지는 본문을 읽지 않고 버린다) */
const BODY_STATUSES = new Set<number>([
  HttpStatus.OK,
  HttpStatus.NOT_FOUND,
  HttpStatus.CONFLICT,
  HttpStatus.GONE,
  HttpStatus.LOCKED,
  HttpStatus.UNPROCESSABLE_ENTITY,
])

/**
 * 결과로 바꿀 수 없는 응답: 2xx인데 계약과 다른 본문, 예상하지 않은 상태 코드(3xx·400 등).
 * 조용히 재시도하면 안 되는 문제라 unavailable로 숨기지 않고 던진다.
 */
export class JobApiError extends Error {
  override readonly name = 'JobApiError'
}

@Injectable()
export class JobApiClient {
  readonly #logger = new Logger('JobApi')

  constructor(@Inject(WORKER_CONFIG) private readonly config: WorkerConfig) {}

  /** 실행 권한(lease) 받기: BullMQ 잡이 가리키는 jobKey·세대 */
  async claim(jobKey: string, generation: number): Promise<ClaimResult> {
    const response = await this.#post('claim', jobKey, { generation })
    if ('outcome' in response) return response
    if (response.status === HttpStatus.OK) {
      const parsed = claimGrantedSchema.safeParse(response.body)
      if (!parsed.success) throw this.#createContractError('claim', jobKey, response.status)
      // api와 워커는 따로 배포된다. 다른 잡·세대의 lease로 GPU 실행을 시작하면 되돌릴 수 없다
      if (parsed.data.jobKey !== jobKey || parsed.data.generation !== generation) {
        throw new JobApiError(`claim 응답의 jobKey·세대가 요청과 다릅니다: job=${jobKey}, 상태 200`)
      }
      return { outcome: 'granted', lease: parsed.data }
    }
    const rejection = this.#parseRejection('claim', jobKey, response)
    switch (rejection.reason) {
      case LEASE_REJECTIONS.superseded:
        return { outcome: 'superseded' }
      case LEASE_REJECTIONS.leaseActive:
        return { outcome: 'lease-active', retryAt: rejection.retryAt }
      case LEASE_REJECTIONS.notFound:
        return { outcome: 'not-found' }
      case LEASE_REJECTIONS.failed:
        return { outcome: 'failed' }
      default:
        throw this.#createContractError('claim', jobKey, response.status, rejection.reason)
    }
  }

  /** lease 연장: claim에서 받은 세대·epoch·lease 토큰(그 밖의 필드는 보내지 않는다) */
  async heartbeat(jobKey: string, lease: HeartbeatRequest): Promise<HeartbeatResult> {
    const { generation, leaseEpoch, leaseToken } = lease
    const response = await this.#post('heartbeat', jobKey, { generation, leaseEpoch, leaseToken })
    if ('outcome' in response) return response
    if (response.status === HttpStatus.OK) {
      const parsed = heartbeatResponseSchema.safeParse(response.body)
      if (!parsed.success) throw this.#createContractError('heartbeat', jobKey, response.status)
      return { outcome: 'extended', ...parsed.data }
    }
    const rejection = this.#parseRejection('heartbeat', jobKey, response)
    switch (rejection.reason) {
      case LEASE_REJECTIONS.leaseLost:
        return { outcome: 'lease-lost' }
      case LEASE_REJECTIONS.notFound:
        return { outcome: 'not-found' }
      default:
        throw this.#createContractError('heartbeat', jobKey, response.status, rejection.reason)
    }
  }

  /** 결과 제출: claim에서 받은 세대·epoch·lease 토큰과 result·digest */
  async complete(jobKey: string, request: CompleteRequest): Promise<CompleteResult> {
    const response = await this.#post('complete', jobKey, request)
    if ('outcome' in response) return response
    if (response.status === HttpStatus.OK) {
      const parsed = completeReceiptSchema.safeParse(response.body)
      if (!parsed.success) throw this.#createContractError('complete', jobKey, response.status)
      return { outcome: 'completed', receipt: parsed.data }
    }
    const parsed = completeRejectionSchema.safeParse(response.body)
    if (!parsed.success || COMPLETE_REJECTION_STATUS[parsed.data.reason] !== response.status) {
      throw this.#createContractError('complete', jobKey, response.status, parsed.data?.reason)
    }
    return { outcome: 'rejected', reason: parsed.data.reason }
  }

  /** 영구 실패 기록: claim에서 받은 세대·epoch·lease 토큰과 실패 kind·단계 */
  async fail(jobKey: string, request: FailRequest): Promise<FailResult> {
    const response = await this.#post('fail', jobKey, request)
    if ('outcome' in response) return response
    if (response.status === HttpStatus.OK) {
      const parsed = failReceiptSchema.safeParse(response.body)
      if (!parsed.success) throw this.#createContractError('fail', jobKey, response.status)
      return { outcome: 'recorded', receipt: parsed.data }
    }
    const parsed = failRejectionSchema.safeParse(response.body)
    if (!parsed.success || FAIL_REJECTION_STATUS[parsed.data.reason] !== response.status) {
      throw this.#createContractError('fail', jobKey, response.status, parsed.data?.reason)
    }
    return { outcome: 'rejected', reason: parsed.data.reason }
  }

  /** POST 하나. 네트워크 오류·시간 초과(본문 읽기 포함)는 unavailable, 200·404·409·410·422·423은 본문과 함께 돌려준다 */
  async #post(operation: Operation, jobKey: string, body: object): Promise<PostResult> {
    const signal = AbortSignal.timeout(this.config.api.timeoutMs)
    let response: Response
    try {
      response = await fetch(this.#buildUrl(operation, jobKey), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.api.token}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        // Bearer 토큰이 다른 곳으로 가지 않게 리다이렉트를 따라가지 않는다(3xx는 예상 밖 상태)
        redirect: 'manual',
        signal,
      })
    } catch {
      return this.#warnUnreachable(operation, jobKey, signal)
    }
    const { status } = response
    if (!BODY_STATUSES.has(status)) {
      await response.body?.cancel().catch(() => {})
      return this.#mapStatusToResult(operation, jobKey, status)
    }
    let text: string
    try {
      text = await response.text()
    } catch {
      return this.#warnUnreachable(operation, jobKey, signal)
    }
    return { status, body: parseJson(text) }
  }

  /** 본문을 쓰지 않는 상태 코드: 401·429·5xx는 결과로, 나머지는 예상 밖 상태라 오류로 던진다 */
  #mapStatusToResult(
    operation: Operation,
    jobKey: string,
    status: number,
  ): JobApiUnauthorized | JobApiUnavailable {
    if (status === HttpStatus.UNAUTHORIZED) {
      this.#logger.warn(`${operation} 인증 거절(401): job=${jobKey}. 워커 토큰 등록을 확인하세요.`)
      return { outcome: 'unauthorized' }
    }
    if (status === HttpStatus.TOO_MANY_REQUESTS || status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.#logger.warn(`${operation} api 응답 불가(${status}): job=${jobKey}`)
      return { outcome: 'unavailable', cause: 'status', status }
    }
    throw new JobApiError(`${operation} 예상하지 않은 상태 코드: job=${jobKey}, 상태 ${status}`)
  }

  /** fetch·본문 읽기 실패: 원본 예외(주소·소켓 정보)는 싣지 않는다 */
  #warnUnreachable(operation: Operation, jobKey: string, signal: AbortSignal): JobApiUnavailable {
    const cause = signal.aborted ? 'timeout' : 'network'
    this.#logger.warn(`${operation} api에 닿지 못함(${cause}): job=${jobKey}`)
    return { outcome: 'unavailable', cause }
  }

  /** 404·409·410·423 본문을 계약의 거절 형태로 읽고, 사유가 계약의 상태 코드(LEASE_REJECTION_STATUS)와 맞는지 확인한다 */
  #parseRejection(operation: Operation, jobKey: string, response: ApiResponse): LeaseRejectionBody {
    const parsed = leaseRejectionSchema.safeParse(response.body)
    if (!parsed.success) throw this.#createContractError(operation, jobKey, response.status)
    if (LEASE_REJECTION_STATUS[parsed.data.reason] !== response.status) {
      throw this.#createContractError(operation, jobKey, response.status, parsed.data.reason)
    }
    return parsed.data
  }

  #createContractError(
    operation: Operation,
    jobKey: string,
    status: number,
    reason?: string,
  ): JobApiError {
    const detail = reason === undefined ? '' : `, 사유 ${reason}`
    return new JobApiError(
      `${operation} 응답이 계약과 다릅니다: job=${jobKey}, 상태 ${status}${detail}`,
    )
  }

  /** <AITUBE_API_URL>/internal/jobs/<jobKey>/<동작>. 기준 URL의 경로 접두사는 유지한다 */
  #buildUrl(operation: Operation, jobKey: string): URL {
    const base = new URL(this.config.api.url)
    if (!base.pathname.endsWith('/')) base.pathname = `${base.pathname}/`
    return new URL(`internal/jobs/${encodeURIComponent(jobKey)}/${operation}`, base)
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
