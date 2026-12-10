import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Res,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common'
import {
  AdminAuthService,
  type AdminLoginResult,
  type AdminSessionResult,
} from './admin-auth.service.js'
import { AdminLoginDto } from './dto/admin-login.dto.js'
import { AdminAuthGuard, readBearerToken, setNoStore } from './guard/admin-auth.guard.js'

type NoStoreResponse = Parameters<typeof setNoStore>[0]

const JSON_MEDIA_TYPE = 'application/json'

/**
 * 관리자 로그인·로그아웃·세션 확인. 웹 서버(Next)가 서버 측에서만 호출한다.
 * 로그인은 브라우저 교차 출처 요청을 받지 않는다: Origin 헤더가 있으면 403, JSON 본문이 아니면 415.
 */
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly adminAuthService: AdminAuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(
    @Body() body: AdminLoginDto,
    @Headers('origin') origin: string | undefined,
    @Headers('content-type') contentType: string | undefined,
    @Res({ passthrough: true }) response: NoStoreResponse,
  ): AdminLoginResult {
    setNoStore(response)
    if (origin !== undefined) {
      throw new ForbiddenException('브라우저에서 직접 로그인할 수 없습니다.')
    }
    if (!isJsonContentType(contentType)) {
      throw new UnsupportedMediaTypeException('JSON 본문만 받습니다.')
    }
    return this.adminAuthService.login(body.username, body.password)
  }

  /** 세션을 즉시 폐기한다. 토큰이 없거나 이미 무효여도 204(로그아웃 결과는 같음) */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) response: NoStoreResponse,
  ): void {
    setNoStore(response)
    this.adminAuthService.logout(readBearerToken(authorization))
  }

  /** 현재 세션 확인(웹 관리자 레이아웃용). 무효면 가드가 401 */
  @Get('session')
  @UseGuards(AdminAuthGuard)
  getSession(@Headers('authorization') authorization: string | undefined): AdminSessionResult {
    return this.adminAuthService.getSession(readBearerToken(authorization))
  }
}

/** 미디어 타입이 정확히 application/json(대소문자 무시)이고 뒤에는 `;` 매개변수만 온다 */
function isJsonContentType(contentType: string | undefined): boolean {
  return (contentType ?? '').toLowerCase().split(';')[0] === JSON_MEDIA_TYPE
}
