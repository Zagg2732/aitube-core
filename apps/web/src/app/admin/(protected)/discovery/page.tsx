import { redirect } from 'next/navigation'
import { fetchDiscoveryPreview } from '@/features/discovery/api/discovery-preview'
import {
  loadReviewHistoryAction,
  reviewChannelAction,
} from '@/features/discovery/api/review-actions'
import { DiscoveryPreview } from '@/features/discovery/components/DiscoveryPreview'
import { parseDecision } from '@/features/discovery/components/decision-tabs'
import { StageTabs } from '@/features/discovery/components/StageTabs'
import { countJudgmentStages } from '@/features/discovery/components/stage-tabs'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'

export default async function DiscoveryPage({ searchParams }: PageProps<'/admin/discovery'>) {
  const decision = parseDecision((await searchParams).decision)
  const result = await fetchDiscoveryPreview(await requireAdminToken())
  // 세션이 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (!result.ok && result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <StageTabs
        current="first"
        counts={result.ok ? countJudgmentStages(result.body) : undefined}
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
