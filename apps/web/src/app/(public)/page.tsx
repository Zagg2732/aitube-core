import type { Metadata } from 'next'
import { fetchPublicVideos } from '@/features/public-video/api/public-videos'
import { PublicFeed } from '@/features/public-video/components/PublicFeed'
import { UnknownCategory } from '@/features/public-video/components/UnknownCategory'
import { parseFeedQuery, toFeedMetadata } from '@/features/public-video/model/feed-page'

export async function generateMetadata({ searchParams }: PageProps<'/'>): Promise<Metadata> {
  return toFeedMetadata(parseFeedQuery(await searchParams))
}

// 캐시 의도: 공개 목록 조회(fetchPublicVideos)가 60초 fetch 캐시(revalidate)를 쓴다.
// 분류·커서(searchParams)를 읽으므로 화면은 요청마다 그리고, API 응답만 60초 동안 재사용한다
export default async function Home({ searchParams }: PageProps<'/'>) {
  const query = parseFeedQuery(await searchParams)
  if (query === null) return <UnknownCategory />
  const result = await fetchPublicVideos(query)
  return (
    <PublicFeed
      category={query.category}
      result={result}
      isFirstPage={query.cursor === undefined}
    />
  )
}
