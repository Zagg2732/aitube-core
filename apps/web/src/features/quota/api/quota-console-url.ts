interface QuotaConsoleUrlInput {
  projectId?: string
  authuser?: string
}

const QUOTA_CONSOLE_URL = 'https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas'
/** authuser는 브라우저의 구글 계정 순번(0 이상 정수)이다 */
const AUTHUSER_PATTERN = /^\d+$/

/**
 * GCP 콘솔의 YouTube Data API v3 할당량 페이지 URL. 프로젝트 ID가 비면 null.
 * authuser는 숫자일 때만 붙인다.
 */
export function buildQuotaConsoleUrl(input: QuotaConsoleUrlInput): string | null {
  const projectId = input.projectId?.trim()
  if (!projectId) return null

  const url = new URL(QUOTA_CONSOLE_URL)
  url.searchParams.set('project', projectId)
  const authuser = input.authuser?.trim()
  if (authuser && AUTHUSER_PATTERN.test(authuser)) url.searchParams.set('authuser', authuser)
  return url.toString()
}
