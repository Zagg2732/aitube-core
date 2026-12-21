// admin 서버 루트 로거. 형식은 @aitube/web-shared/server-logger가 정하고 이 앱은 service.name만 정한다.
import 'server-only'
import { createServerLogger } from '@aitube/web-shared/server-logger'

const SERVICE_NAME = 'aitube-admin'

/** 서버 루트 로거(동기 stdout). 시험은 이 export를 캡처 로거로 바꾼다 */
export const serverLogger = createServerLogger(SERVICE_NAME)
