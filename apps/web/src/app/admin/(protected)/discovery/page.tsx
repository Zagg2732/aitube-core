import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { ADMIN_LOGIN_PATH, ADMIN_SESSION_COOKIE } from '@/features/admin-auth/api/admin-auth'
import { fetchDiscoveryPreview } from '@/features/discovery/api/discovery-preview'
import { DiscoveryPreview } from '@/features/discovery/components/DiscoveryPreview'
import { parseDecision } from '@/features/discovery/components/decision-tabs'
import { StageTabs } from '@/features/discovery/components/StageTabs'
import { countJudgmentStages } from '@/features/discovery/components/stage-tabs'
import { loadReviewHistoryAction, reviewChannelAction } from './actions'

// 빌드 때 API를 부르지 않고 매 요청마다 새로 조회한다.
export const dynamic = 'force-dynamic'

export default async function DiscoveryPage({ searchParams }: PageProps<'/admin/discovery'>) {
  const decision = parseDecision((await searchParams).decision)
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value
  const result = await fetchDiscoveryPreview({ token })
  // 세션이 없거나 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (!result.ok && result.unauthorized) redirect(ADMIN_LOGIN_PATH)

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <StageTabs
        current="first"
        counts={result.ok ? countJudgmentStages(result.data) : undefined}
      />
      <h1 className="text-2xl font-semibold tracking-tight">1차 판정 (자동 필터)</h1>
      <DiscoveryPreview
        result={result}
        decision={decision}
        reviewAction={reviewChannelAction}
        historyAction={loadReviewHistoryAction}
      />
    </div>
  )
}
