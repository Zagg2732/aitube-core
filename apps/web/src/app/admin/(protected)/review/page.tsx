import { redirect } from 'next/navigation'
import { fetchDiscoveryPreview } from '@/features/discovery/api/discovery-preview'
import {
  loadReviewHistoryAction,
  reviewChannelAction,
} from '@/features/discovery/api/review-actions'
import { BatchCollectionForm } from '@/features/discovery/components/BatchCollectionForm'
import { ReviewQueue } from '@/features/discovery/components/ReviewQueue'
import { StageTabs } from '@/features/discovery/components/StageTabs'
import { countJudgmentStages } from '@/features/discovery/model/judgment-stage'
import { parseReviewTab } from '@/features/discovery/model/review-tabs'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'
import { collectDiscoveryUploadsAction } from './actions'

/** 2차 판정(사용자): 기존 프리뷰 응답을 재사용해 1차 pass·review 채널만 상태 탭으로 보여준다 */
export default async function ReviewPage({ searchParams }: PageProps<'/admin/review'>) {
  const tab = parseReviewTab((await searchParams).status)
  const result = await fetchDiscoveryPreview(await requireAdminToken())
  // 세션이 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (!result.ok && result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)

  return (
    <div className="flex max-w-3xl flex-col gap-6 2xl:max-w-none">
      <StageTabs
        current="second"
        counts={result.ok ? countJudgmentStages(result.body) : undefined}
      />
      <h1 className="text-2xl font-semibold tracking-tight">2차 판정 (사용자)</h1>
      <BatchCollectionForm kind="uploads" action={collectDiscoveryUploadsAction} />
      <ReviewQueue
        result={result}
        tab={tab}
        reviewAction={reviewChannelAction}
        historyAction={loadReviewHistoryAction}
      />
    </div>
  )
}
