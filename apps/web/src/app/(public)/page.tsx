import { fetchPublicVideos } from '@/features/public-video/api/public-videos'
import { PublicFeed } from '@/features/public-video/components/PublicFeed'
import { parseFeedQuery } from '@/features/public-video/model/feed-page'

// 캐시 의도: 공개 목록 조회(fetchPublicVideos)가 60초 fetch 캐시(revalidate)를 쓴다.
// 커서(searchParams)를 읽으므로 화면은 요청마다 그리고, API 응답만 60초 동안 재사용한다
export default async function Home({ searchParams }: PageProps<'/'>) {
  const query = parseFeedQuery(await searchParams)
  const result = await fetchPublicVideos(query)
  return <PublicFeed result={result} isFirstPage={query.cursor === undefined} />
}
