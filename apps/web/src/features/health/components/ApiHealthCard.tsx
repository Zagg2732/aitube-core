import type { ApiHealthResult } from '../api/api-health'

interface ApiHealthCardProps {
  result: ApiHealthResult
}

/** 오류 제목은 원인(응답 없음·오류 상태)을 구분한다. 헬스는 공개 조회라 unauthorized가 오지 않는다 */
const FAILURE_TITLES: Record<Exclude<ApiHealthResult, { ok: true }>['failure'], string> = {
  unreachable: 'API 연결 실패',
  http: 'API 비정상',
  unauthorized: 'API 비정상',
}

/** API 헬스 조회 결과 카드. 오류 화면에는 API 주소를 렌더링하지 않는다. */
export function ApiHealthCard({ result }: ApiHealthCardProps) {
  if (result.ok) {
    return (
      <section
        data-testid="api-health"
        data-state="ok"
        className="rounded-lg border border-emerald-300 bg-emerald-50 p-5 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-50"
      >
        <h2 className="mb-3 text-lg font-medium">API 정상</h2>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="font-medium">status</dt>
          <dd data-testid="api-status">{result.body.status}</dd>
          <dt className="font-medium">bootId</dt>
          <dd data-testid="api-boot-id" className="font-mono break-all">
            {result.body.bootId}
          </dd>
          <dt className="font-medium">startedAt</dt>
          <dd data-testid="api-started-at" className="font-mono">
            {result.body.startedAt}
          </dd>
        </dl>
      </section>
    )
  }

  return (
    <section
      role="alert"
      data-testid="api-health"
      data-state="error"
      data-failure={result.failure}
      className="rounded-lg border border-red-300 bg-red-50 p-5 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50"
    >
      <h2 className="mb-3 text-lg font-medium">{FAILURE_TITLES[result.failure]}</h2>
      <p className="text-sm">{result.message}</p>
    </section>
  )
}
