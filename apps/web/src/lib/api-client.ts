// web의 api 전송 함수: 공용 전송 핵심을 이 앱의 서버 로거에 묶는다. 토큰을 붙이지 않는다(관리자 호출은 admin-api-client).
import 'server-only'
import { createApiClient } from '@aitube/web-shared/api-client'
import { serverLogger } from './server-logger'

export const { requestApi, sendApi } = createApiClient(serverLogger)
