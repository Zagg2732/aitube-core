// 워커 내부 API(/internal/jobs/…) 보호(pipeline 기능 소유 가드). 등록된 워커 토큰(`Authorization: Bearer <토큰>`)만 통과한다.
// 토큰 검증은 PipelineWorkerService가 SHA-256 해시로 한다(원문 저장·로그 없음).
import { WORKER_TOKEN_PATTERN } from '@aitube/job-contracts'
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { PipelineWorkerService } from '../pipeline.service.js'

/** 가드를 통과한 요청. workerId는 서버가 토큰으로 찾은 값이다 */
export interface WorkerRequest {
  headers: Record<string, string | string[] | undefined>
  workerId?: string
}

interface HeaderResponse {
  setHeader(name: string, value: string): unknown
}

export const WORKER_UNAUTHORIZED_MESSAGE = '워커 인증이 필요합니다.'

const BEARER_HEADER_PATTERN = /^Bearer (\S+)$/

/**
 * 등록·활성 워커의 토큰이 아니면 핸들러 전에 401로 끝낸다.
 * 응답은 lease 토큰을 담을 수 있으므로 성공·실패와 무관하게 no-store로 표시한다.
 * 클라이언트가 보낸 신원 값은 보지 않고, 통과하면 토큰으로 찾은 워커 ID를 request.workerId에 올린다(덮어쓴다).
 */
@Injectable()
export class WorkerAuthGuard implements CanActivate {
  constructor(private readonly workerService: PipelineWorkerService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp()
    const response = http.getResponse<HeaderResponse>()
    response.setHeader('Cache-Control', 'no-store')
    const request = http.getRequest<WorkerRequest>()
    request.workerId = undefined
    const token = readBearerToken(request.headers.authorization)
    const workerId = token === null ? null : await this.workerService.findWorkerId(token)
    if (workerId !== null) {
      request.workerId = workerId
      return true
    }
    response.setHeader('WWW-Authenticate', 'Bearer')
    throw new UnauthorizedException(WORKER_UNAUTHORIZED_MESSAGE)
  }
}

/** Authorization 헤더의 워커 토큰. 형식이 아니면 null(저장소 조회 없음) */
function readBearerToken(header: string | string[] | undefined): string | null {
  const token = typeof header === 'string' ? BEARER_HEADER_PATTERN.exec(header)?.[1] : undefined
  return token !== undefined && WORKER_TOKEN_PATTERN.test(token) ? token : null
}
