import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { fetchSearchResults } from '@/features/search/api/search'
import { SearchGuide } from '@/features/search/components/SearchGuide'
import { SearchResults } from '@/features/search/components/SearchResults'
import { FORWARDED_FOR_HEADER, parseClientIp } from '@/features/search/model/client-ip'
import { parseSearchQuery, toSearchMetadata } from '@/features/search/model/search-page'

export async function generateMetadata({ searchParams }: PageProps<'/search'>): Promise<Metadata> {
  const { q } = await searchParams
  return toSearchMetadata(parseSearchQuery(q))
}

// 캐시 의도: 검색 조회(fetchSearchResults)는 no-store라 요청마다 api를 부른다(검색 결과 캐시 없음).
// 검색어(searchParams)와 요청 헤더를 읽으므로 화면도 요청마다 그린다
export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const query = parseSearchQuery((await searchParams).q)
  if (query === null) return <SearchGuide />
  const clientIp = parseClientIp((await headers()).get(FORWARDED_FOR_HEADER))
  const result = await fetchSearchResults(query, clientIp)
  return <SearchResults query={query} result={result} />
}
