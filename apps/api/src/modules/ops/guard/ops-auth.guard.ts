// 운영 API(/ops/…) 보호(ops 기능 소유 가드). 설정 토큰 AUTOMATION_API_TOKEN(`Authorization: Bearer <토큰>`)만 통과한다.
import { createHash, timingSafeEqual } from 'node:crypto'
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import type { AutomationAuthConfig } from '../../../common/config/api-config.js'
import { AUTOMATION_AUTH_CONFIG } from '../../../common/config/api-config.module.js'
import { AUTOMATION_CONSUMER, type OpsConsumer } from '../domain/event-delivery.js'

/** 가드를 통과한 요청. opsConsumer는 서버가 정한 값이다 */
export interface OpsRequest {
  headers: Record<string, string | string[] | undefined>
  opsConsumer?: OpsConsumer
}

interface HeaderResponse {
  setHeader(name: string, value: string): unknown
}

export const OPS_UNAUTHORIZED_MESSAGE = '운영 API 인증이 필요합니다.'

const BEARER_HEADER_PATTERN = /^Bearer (\S+)$/

/**
 * 설정 토큰과 같은 Bearer 토큰이 아니면 핸들러 전에 401로 끝낸다(설정이 비면 모두 401: fail closed). 실패 사유는 구분하지 않는다.
 * 비교는 SHA-256 두 값의 timingSafeEqual이라 길이·내용 차이가 시간에 드러나지 않는다.
 * 응답은 임대 토큰을 담으므로 가드를 거친 응답(통과·401 모두)은 no-store로 표시한다(가드 앞 본문 파서 400은 제외). 통과하면 소비자(n8n)를 request.opsConsumer에 올린다(덮어쓴다)
 */
@Injectable()
export class OpsAuthGuard implements CanActivate {
  readonly #tokenHash: Buffer | null

  constructor(@Inject(AUTOMATION_AUTH_CONFIG) config: AutomationAuthConfig) {
    this.#tokenHash = config.token === null ? null : hashSha256(config.token)
  }

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp()
    const response = http.getResponse<HeaderResponse>()
    response.setHeader('Cache-Control', 'no-store')
    const request = http.getRequest<OpsRequest>()
    request.opsConsumer = undefined
    const header = request.headers.authorization
    const token = typeof header === 'string' ? BEARER_HEADER_PATTERN.exec(header)?.[1] : undefined
    if (this.#tokenHash !== null && token !== undefined) {
      if (timingSafeEqual(hashSha256(token), this.#tokenHash)) {
        request.opsConsumer = AUTOMATION_CONSUMER
        return true
      }
    }
    response.setHeader('WWW-Authenticate', 'Bearer')
    throw new UnauthorizedException(OPS_UNAUTHORIZED_MESSAGE)
  }
}

function hashSha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}
