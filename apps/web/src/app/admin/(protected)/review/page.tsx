import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { ADMIN_LOGIN_PATH, ADMIN_SESSION_COOKIE } from '@/features/admin-auth/api/admin-auth'
import { fetchDiscoveryPreview } from '@/features/discovery/api/discovery-preview'
import { ReviewQueue } from '@/features/discovery/components/ReviewQueue'
import { parseReviewTab } from '@/features/discovery/components/review-tabs'
import { StageTabs } from '@/features/discovery/components/StageTabs'
import { countJudgmentStages } from '@/features/discovery/components/stage-tabs'
import { loadReviewHistoryAction, reviewChannelAction } from '../discovery/actions'

// 빌드 때 API를 부르지 않고 매 요청마다 새로 조회한다.
export const dynamic = 'force-dynamic'

/** 2차 판정(사용자): 기존 프리뷰 응답을 재사용해 1차 pass·review 채널만 상태 탭으로 보여준다 */
export default async function ReviewPage({ searchParams }: PageProps<'/admin/review'>) {
  const tab = parseReviewTab((await searchParams).status)
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value
  const result = await fetchDiscoveryPreview({ token })
  // 세션이 없거나 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (!result.ok && result.unauthorized) redirect(ADMIN_LOGIN_PATH)

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <StageTabs
        current="second"
        counts={result.ok ? countJudgmentStages(result.data) : undefined}
      />
      <h1 className="text-2xl font-semibold tracking-tight">2차 판정 (사용자)</h1>
      <ReviewQueue
        result={result}
        tab={tab}
        reviewAction={reviewChannelAction}
        historyAction={loadReviewHistoryAction}
      />
    </div>
  )
}
