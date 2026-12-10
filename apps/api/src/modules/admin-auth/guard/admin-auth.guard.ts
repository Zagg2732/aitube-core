// 관리자 전용 HTTP 경로 보호(admin-auth 기능 소유 가드). 다른 기능의 Controller는 이 파일에서 AdminAuthGuard 클래스만
// 직접 import해 @UseGuards(AdminAuthGuard)로 적용한다(B-1 Guard·Pipe 예외). 이 파일의 토큰·타입·유틸은 기능 내부용이다.
// 세션 검증기는 AdminAuthModule이 ADMIN_SESSION_VERIFIER로 전역 제공한다.
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common'

export interface AdminSessionVerifier {
  /** 서버가 발급했고 만료·폐기되지 않은 세션 토큰이면 그 세션의 관리자 식별자, 아니면 null */
  getSessionAdmin(token: string): string | null
}

interface HeaderRequest {
  headers: Record<string, string | string[] | undefined>
  /** 검증을 통과하면 가드가 세션의 관리자 식별자(서버 값)를 올린다. Controller는 @Req()로 읽는다 */
  adminId?: string
}

interface HeaderResponse {
  setHeader(name: string, value: string): unknown
}

/** 세션 검증기 DI 토큰. 구현(AdminAuthService)은 AdminAuthModule이 전역으로 제공한다. */
export const ADMIN_SESSION_VERIFIER = Symbol('ADMIN_SESSION_VERIFIER')

const UNAUTHORIZED_MESSAGE = '관리자 로그인이 필요합니다.'
/** `Authorization: Bearer <세션 토큰>`. 토큰은 서버가 발급한 base64url */
const ADMIN_BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]{16,128})$/

/**
 * 유효한 관리자 세션이 없으면 핸들러(데이터 조회) 전에 401로 끝낸다.
 * 성공·실패와 무관하게 응답을 no-store로 표시한다. 검증기가 없는 컨텍스트에서는 모두 거부한다(fail closed).
 * 클라이언트가 보낸 역할·신원 헤더는 보지 않고, 서버가 발급한 세션 토큰만 검증한다.
 * 통과하면 세션의 관리자 식별자를 request.adminId에 올린다(클라이언트가 넣은 값은 덮어쓴다).
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    @Optional()
    @Inject(ADMIN_SESSION_VERIFIER)
    private readonly verifier: AdminSessionVerifier | undefined,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp()
    const response = http.getResponse<HeaderResponse>()
    setNoStore(response)
    const request = http.getRequest<HeaderRequest>()
    request.adminId = undefined
    const token = readBearerToken(request.headers.authorization)
    const adminId = token === null ? null : (this.verifier?.getSessionAdmin(token) ?? null)
    if (adminId !== null) {
      request.adminId = adminId
      return true
    }
    response.setHeader('WWW-Authenticate', 'Bearer')
    throw new UnauthorizedException(UNAUTHORIZED_MESSAGE)
  }
}

/** 응답을 어떤 캐시에도 저장하지 않게 한다(인증·관리자 응답) */
export function setNoStore(response: HeaderResponse): void {
  response.setHeader('Cache-Control', 'no-store')
}

/** `Authorization: Bearer <토큰>`에서 토큰만 꺼낸다. 형식이 다르면 null */
export function readBearerToken(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null
  return ADMIN_BEARER_PATTERN.exec(header)?.[1] ?? null
}
