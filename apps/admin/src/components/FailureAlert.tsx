import type { ApiFailure } from '@aitube/web-shared/api-client'
import { FailureAlert as SharedFailureAlert } from '@aitube/web-shared/components/FailureAlert'

interface FailureAlertProps {
  failure: ApiFailure['failure']
  message: string
}

/** 관리자 화면의 세션 만료·폐기(401) 제목. 공용 컴포넌트에 두지 않아 공개 빌드에 실리지 않는다 */
const ADMIN_UNAUTHORIZED_TITLE = '관리자 로그인이 필요합니다'

/** 관리자 화면 조회 실패 안내: 공용 안내에 관리자 401 제목을 얹는다 */
export function FailureAlert({ failure, message }: FailureAlertProps) {
  return (
    <SharedFailureAlert
      failure={failure}
      message={message}
      unauthorizedTitle={ADMIN_UNAUTHORIZED_TITLE}
    />
  )
}
