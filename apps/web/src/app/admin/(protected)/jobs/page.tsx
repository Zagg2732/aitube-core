import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { redirect } from 'next/navigation'
import { fetchFeaturedVideo } from '@/features/catalog/api/admin-featured-video'
import { FeaturedVideoCard } from '@/features/catalog/components/FeaturedVideoCard'
import { fetchJobList } from '@/features/pipeline/api/pipeline-jobs'
import { JobList } from '@/features/pipeline/components/JobList'
import { JobListRefreshButton } from '@/features/pipeline/components/JobListRefreshButton'
import { JobSubmitForm } from '@/features/pipeline/components/JobSubmitForm'
import { parseJobFilter } from '@/features/pipeline/model/job-filter'
import { toVideoResultHref } from '@/features/pipeline/model/video-result-query'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'
import {
  clearFeaturedVideoAction,
  rerunJobAction,
  retryJobAction,
  submitJobAction,
} from './actions'

/** 관리자 영상 처리 화면: 영상 링크 제출 + 영상별 전사·요약 목록(필터·재시도·재전사). 폴링 없이 새로고침·변이 후 갱신 */
export default async function JobsPage({ searchParams }: PageProps<'/admin/jobs'>) {
  const filter = parseJobFilter((await searchParams).status)
  const token = await requireAdminToken()
  const [result, featuredResult] = await Promise.all([
    fetchJobList(token, filter),
    fetchFeaturedVideo(token),
  ])
  // 세션이 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (!result.ok && result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
  if (!featuredResult.ok && featuredResult.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)

  const featured = featuredResult.ok ? featuredResult.body.featured : null
  const featuredRow =
    result.ok && featured
      ? result.body.items.find((item) => item.videoId === featured.videoId)
      : undefined

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">영상 처리</h1>
        <JobListRefreshButton />
      </div>
      <div className="max-w-5xl">
        <JobSubmitForm action={submitJobAction} />
      </div>
      {featuredResult.ok ? (
        <FeaturedVideoCard
          featured={featured && { ...featured, href: toVideoResultHref(featured.videoId) }}
          video={featuredRow}
          clearAction={clearFeaturedVideoAction}
        />
      ) : (
        <FailureAlert failure={featuredResult.failure} message={featuredResult.message} />
      )}
      <JobList
        result={result}
        filter={filter}
        featuredVideoId={featured?.videoId}
        retryAction={retryJobAction}
        rerunAction={rerunJobAction}
      />
    </div>
  )
}
