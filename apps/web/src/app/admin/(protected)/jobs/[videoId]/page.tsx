import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { HttpStatus } from '@aitube/web-shared/http-status'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { fetchFeaturedVideo } from '@/features/catalog/api/admin-featured-video'
import { FeaturedVideoForm } from '@/features/catalog/components/FeaturedVideoForm'
import { fetchVideoResult } from '@/features/pipeline/api/video-result'
import { VideoResult } from '@/features/pipeline/components/VideoResult'
import { JOBS_PATH } from '@/features/pipeline/model/jobs-nav'
import { isVideoId } from '@/features/pipeline/model/video-id'
import { parseGenerationSelection } from '@/features/pipeline/model/video-result-query'
import { ADMIN_LOGIN_PATH, requireAdminToken } from '@/lib/admin-session'
import { setFeaturedVideoAction } from './actions'

/** 관리자 영상 결과 상세: 요약·전사 결과(세대 선택 ?transcriptGeneration=·?summaryGeneration=) */
export default async function VideoResultPage({
  params,
  searchParams,
}: PageProps<'/admin/jobs/[videoId]'>) {
  const [{ videoId }, query, token] = await Promise.all([params, searchParams, requireAdminToken()])
  // 경로의 videoId는 입력 경계: 영상 ID 형식만 API 경로 세그먼트로 보낸다
  if (!isVideoId(videoId)) notFound()
  const selection = parseGenerationSelection(query)
  const [result, featuredResult] = await Promise.all([
    fetchVideoResult(token, videoId, selection),
    fetchFeaturedVideo(token),
  ])
  // 세션이 만료·폐기되면 API가 401: 데이터 없이 로그인으로 보낸다
  if (!result.ok && result.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
  if (!featuredResult.ok && featuredResult.failure === 'unauthorized') redirect(ADMIN_LOGIN_PATH)
  // 404 = 이 영상의 전사 잡이 없거나 요청한 세대의 리비전이 없음(확인된 부재)
  if (!result.ok && result.failure === 'http' && result.status === HttpStatus.NOT_FOUND) {
    notFound()
  }
  const featured = featuredResult.ok ? featuredResult.body.featured : null
  const currentFeatured = featured?.videoId === videoId ? { reasonText: featured.reasonText } : null

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link href={JOBS_PATH} prefetch={false} className="self-start text-sm underline">
        영상 처리 목록으로 돌아가기
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">영상 결과</h1>
      {result.ok && featuredResult.ok && (
        <FeaturedVideoForm
          action={setFeaturedVideoAction.bind(null, videoId)}
          currentFeatured={currentFeatured}
        />
      )}
      {!featuredResult.ok && (
        <FailureAlert failure={featuredResult.failure} message={featuredResult.message} />
      )}
      <VideoResult result={result} selection={selection} />
    </div>
  )
}
