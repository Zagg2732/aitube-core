import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import {
  fetchPublicVideoDetail,
  fetchPublicVideos,
} from '@/features/public-video/api/public-videos'
import { VideoDetail } from '@/features/public-video/components/VideoDetail'
import { VideoDetailFailure } from '@/features/public-video/components/VideoDetailFailure'
import { findTabCategory } from '@/features/public-video/model/category'
import {
  isMissingVideo,
  parseStartSecond,
  toDetailMetadata,
} from '@/features/public-video/model/video-detail'

export async function generateMetadata({
  params,
}: PageProps<'/videos/[videoId]'>): Promise<Metadata> {
  const { videoId } = await params
  return toDetailMetadata(await fetchPublicVideoDetail(videoId))
}

// 캐시 의도: 상세·같은 분류 목록 조회가 60초 fetch 캐시(revalidate)를 쓴다.
// 시각(?t=)을 읽으므로 화면은 요청마다 그리고, API 응답만 60초 동안 재사용한다.
// 같은 분류 목록은 상세의 분류를 알아야 부를 수 있어 상세 다음에 부른다
export default async function VideoDetailPage({
  params,
  searchParams,
}: PageProps<'/videos/[videoId]'>) {
  const [{ videoId }, { t }] = await Promise.all([params, searchParams])
  const result = await fetchPublicVideoDetail(videoId)
  if (isMissingVideo(result)) notFound()
  if (!result.ok) return <VideoDetailFailure failure={result.failure} message={result.message} />
  const category = findTabCategory(result.body.category)
  const sameCategory =
    category === null ? null : { category, result: await fetchPublicVideos({ category }) }
  return (
    <VideoDetail video={result.body} startSec={parseStartSecond(t)} sameCategory={sameCategory} />
  )
}
