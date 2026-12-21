// admin의 api 전송 함수: 공용 전송 핵심을 이 앱의 서버 로거에 묶는다. 토큰은 admin-api-client가 붙인다(로그인 호출만 토큰 없이 직접 쓴다).
import 'server-only'
import { createApiClient } from '@aitube/web-shared/api-client'
import { serverLogger } from './server-logger'

export const { requestApi, sendApi } = createApiClient(serverLogger)
