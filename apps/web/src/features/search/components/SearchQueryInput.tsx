'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { SEARCH_PAGE_PATH, toSearchInputQuery } from '../model/search-page'
import { SearchQueryField } from './SearchQueryField'

/**
 * 머리줄 검색 입력. 검색 화면에서는 지금 검색어(api에 보낸 다듬은 값)를 채워 두고, 다른 화면에서는 비운다.
 * 요청마다 그리는 화면(검색 화면 포함)은 서버 렌더에서 검색어가 채워진다(JS 없이 동작).
 * q가 여러 개면 본문과 같이 검색어가 없는 것으로 보고 비운다. 레이아웃은 화면을 옮겨도 남으므로 검색어가 바뀌면 key로 입력을 새로 만든다
 */
export function SearchQueryInput() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const query = pathname === SEARCH_PAGE_PATH ? toSearchInputQuery(searchParams.getAll('q')) : ''
  return <SearchQueryField key={query} defaultValue={query} />
}
