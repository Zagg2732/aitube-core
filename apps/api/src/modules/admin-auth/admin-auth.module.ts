import { Global, Module } from '@nestjs/common'
import { ApiConfigModule } from '../../common/config/api-config.module.js'
import { AdminAuthController } from './admin-auth.controller.js'
import { AdminAuthService } from './admin-auth.service.js'
import { ADMIN_SESSION_VERIFIER } from './guard/admin-auth.guard.js'

/**
 * 단일 관리자 인증. 세션 검증기(ADMIN_SESSION_VERIFIER)를 전역으로 내보내, AdminAuthGuard를 @UseGuards로 붙인
 * 다른 기능의 Controller가 이 모듈을 Nest imports에 넣지 않아도 HTTP 앱에서 가드가 검증기를 받는다.
 * 이 모듈이 없는 컨텍스트(CLI의 DiscoveryModule 등)에서는 검증기가 없어 가드가 모두 거부한다(fail closed).
 */
@Global()
@Module({
  imports: [ApiConfigModule.forFeature('adminAuth')],
  controllers: [AdminAuthController],
  providers: [AdminAuthService, { provide: ADMIN_SESSION_VERIFIER, useExisting: AdminAuthService }],
  exports: [ADMIN_SESSION_VERIFIER],
})
export class AdminAuthModule {}
