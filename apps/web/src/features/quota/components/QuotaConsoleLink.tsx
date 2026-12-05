import { connection } from 'next/server'
import { buildQuotaConsoleUrl } from '../api/quota-console-url'

/**
 * 사이드바의 GCP 할당량 콘솔 바로가기.
 * connection() 뒤에 env를 읽어 빌드 시점이 아니라 요청 시점 값을 쓴다(standalone 하나를 환경별로 재사용).
 */
export async function QuotaConsoleLink() {
  await connection()
  const href = buildQuotaConsoleUrl({
    projectId: process.env.AITUBE_GCP_PROJECT_ID,
    authuser: process.env.AITUBE_GCP_AUTHUSER,
  })

  if (!href) {
    return (
      <span className="px-3 py-2 text-xs text-zinc-400">
        API 할당량 (AITUBE_GCP_PROJECT_ID 미설정)
      </span>
    )
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-md px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
    >
      API 할당량 ↗<span className="sr-only"> (새 탭에서 GCP 콘솔 열기)</span>
    </a>
  )
}
