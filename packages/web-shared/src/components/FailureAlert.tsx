import type { ApiFailure } from '../api-client'

interface FailureAlertProps {
  failure: ApiFailure['failure']
  message: string
  /** unauthorized 제목. 앱마다 다르면 앱이 넘긴다(관리자 앱: 관리자 로그인 안내) */
  unauthorizedTitle?: string
}

/** 오류 제목은 원인(연결 실패·상태 오류)을 구분하고, 본문은 엔드포인트의 고정 안내다 */
const FAILURE_TITLES: Record<ApiFailure['failure'], string> = {
  unreachable: 'API에 연결할 수 없습니다',
  http: 'API가 오류 상태를 반환했습니다',
  unauthorized: '로그인이 필요합니다',
}

/** 조회 실패 안내(두 웹 앱 공용) */
export function FailureAlert({ failure, message, unauthorizedTitle }: FailureAlertProps) {
  const title =
    failure === 'unauthorized' && unauthorizedTitle ? unauthorizedTitle : FAILURE_TITLES[failure]
  return (
    <section
      role="alert"
      className="rounded-lg border border-red-300 bg-red-50 p-5 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50"
    >
      <h2 className="mb-1 font-medium">{title}</h2>
      <p className="text-sm">{message}</p>
    </section>
  )
}
