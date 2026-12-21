import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { redirect } from 'next/navigation'
import { fetchDiscoverySearchDefaults } from '@/features/discovery/api/discovery-collection'
import { fetchDiscoveryPreview } from '@/features/discovery/api/discovery-preview'
import {
  loadReviewHistoryAction,
  reviewChannelAction,
} from '@/features/discovery/api/review-actions'
import { DiscoveryPreview } from '@/features/discovery/components/DiscoveryPreview'
import { DiscoverySearchForm } from '@/features/discovery/components/DiscoverySearchForm'
import { StageTabs } from '@/features/discovery/components/StageTabs'
import { parseDecision } from '@/features/discovery/model/decision-tabs'
import { countJudgmentStages } from '@/features/discovery/model/judgment-stage'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'
import { collectDiscoverySearchAction } from './actions'

export default async function DiscoveryPage({ searchParams }: PageProps<'/admin/discovery'>) {
  const decision = parseDecision((await searchParams).decision)
  const token = await requireAdminToken()
  const [result, defaults] = await Promise.all([
    fetchDiscoveryPreview(token),
    fetchDiscoverySearchDefaults(token),
  ])
  // 세션이 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (
    (!result.ok && result.failure === 'unauthorized') ||
    (!defaults.ok && defaults.failure === 'unauthorized')
  ) {
    redirect(ADMIN_LOGIN_PATH)
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6 2xl:max-w-none">
      <StageTabs
        current="first"
        counts={result.ok ? countJudgmentStages(result.body) : undefined}
      />
      <h1 className="text-2xl font-semibold tracking-tight">1차 판정 (자동 필터)</h1>
      {defaults.ok ? (
        <DiscoverySearchForm defaults={defaults.body} action={collectDiscoverySearchAction} />
      ) : (
        <FailureAlert failure={defaults.failure} message={defaults.message} />
      )}
      <DiscoveryPreview
        result={result}
        decision={decision}
        reviewAction={reviewChannelAction}
        historyAction={loadReviewHistoryAction}
      />
    </div>
  )
}
