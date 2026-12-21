import 'server-only'
import { buildQuotaConsoleUrl } from '../model/build-quota-console-url'

/** 요청 시점 env(AITUBE_GCP_PROJECT_ID·AITUBE_GCP_AUTHUSER)로 만든 할당량 콘솔 URL. 프로젝트 ID가 없으면 null */
export function findQuotaConsoleUrl(): string | null {
  return buildQuotaConsoleUrl({
    projectId: process.env.AITUBE_GCP_PROJECT_ID,
    authuser: process.env.AITUBE_GCP_AUTHUSER,
  })
}
