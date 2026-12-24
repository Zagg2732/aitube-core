import type { AdminJobFilter, AdminJobPageSize, AdminJobSort } from '@aitube/contracts'

/** 관리자 잡 목록 화면의 URL 쿼리(?status=&sort=&size=&page=). API 쿼리와 같은 이름·값이다 */
export interface JobListQuery {
  status: AdminJobFilter
  sort: AdminJobSort
  size: AdminJobPageSize
  page: number
}

/** Next searchParams의 값(같은 키가 여러 번이면 배열) */
type SearchParamValue = string | string[] | undefined

interface JobFilterTab {
  filter: AdminJobFilter
  label: string
}

interface JobSortTab {
  sort: AdminJobSort
  label: string
}

/** 쪽 이동 링크. 이동할 쪽이 없으면 null(현재가 처음·마지막 쪽) */
export interface JobPageNav {
  first: number | null
  previous: number | null
  /** 현재 쪽 주변 번호(오름차순) */
  pages: number[]
  next: number | null
  last: number | null
}

/** 탭 순서 고정(전체가 기본·첫 탭) */
export const JOB_FILTER_TABS: readonly JobFilterTab[] = [
  { filter: 'all', label: '전체' },
  { filter: 'active', label: '진행 중' },
  { filter: 'failed', label: '실패' },
]

/** 정렬 탭(최종 처리 시각이 기본·첫 탭). 모두 최신·많은 순이다 */
export const JOB_SORT_TABS: readonly JobSortTab[] = [
  { sort: 'processed', label: '최종 처리 시각' },
  { sort: 'uploaded', label: '업로드 날짜' },
  { sort: 'views', label: '조회수' },
  { sort: 'likes', label: '좋아요' },
]

// biome-ignore lint/style/noMagicNumbers: 계약 AdminJobPageSize 값 목록 자체(이름 상수)
export const JOB_PAGE_SIZES: readonly AdminJobPageSize[] = [10, 30, 50, 100]

export const DEFAULT_JOB_LIST_QUERY: JobListQuery = {
  status: 'all',
  sort: 'processed',
  size: 50,
  page: 1,
}

/** API의 page 상한과 같다. 넘으면 400이라 1쪽으로 정규화한다 */
const MAX_PAGE = 10_000
/** 현재 쪽 앞뒤로 보이는 번호 수 */
const PAGE_RADIUS = 2
const PAGE_PATTERN = /^[1-9]\d*$/

/** URL 쿼리를 목록 조건으로 해석한다. 없거나 잘못된 값(배열 포함)은 항목별 기본값이다 */
export function parseJobListQuery(params: {
  status?: SearchParamValue
  sort?: SearchParamValue
  size?: SearchParamValue
  page?: SearchParamValue
}): JobListQuery {
  const { status, sort, size, page } = params
  const pageNumber = typeof page === 'string' && PAGE_PATTERN.test(page) ? Number(page) : 0
  return {
    status: JOB_FILTER_TABS.find((tab) => tab.filter === status)?.filter ?? 'all',
    sort: JOB_SORT_TABS.find((tab) => tab.sort === sort)?.sort ?? DEFAULT_JOB_LIST_QUERY.sort,
    size: JOB_PAGE_SIZES.find((value) => String(value) === size) ?? DEFAULT_JOB_LIST_QUERY.size,
    page: pageNumber >= 1 && pageNumber <= MAX_PAGE ? pageNumber : DEFAULT_JOB_LIST_QUERY.page,
  }
}

/** 화면 링크·API 경로에 붙이는 쿼리 문자열(?로 시작, 항상 네 값을 모두 싣는다) */
export function toJobListSearch({ status, sort, size, page }: JobListQuery): string {
  return `?status=${status}&sort=${sort}&size=${size}&page=${page}`
}

/** 마지막 쪽 번호(영상이 없어도 1) */
export function getLastJobPage(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size))
}

/**
 * 쪽 이동 링크 계산. 영상이 한 쪽 안에 다 들어가고 1쪽이면 null(보일 것이 없다).
 * 마지막 쪽을 넘는 page(그사이 목록이 줄었음)에서는 이전·처음으로 되돌아갈 수 있게 마지막 쪽 기준으로 번호를 보인다
 */
export function buildJobPageNav(page: number, total: number, size: number): JobPageNav | null {
  const lastPage = getLastJobPage(total, size)
  if (lastPage === 1 && page === 1) return null
  const anchor = Math.min(page, lastPage)
  const start = Math.max(1, anchor - PAGE_RADIUS)
  const end = Math.min(lastPage, anchor + PAGE_RADIUS)
  return {
    first: page > 1 ? 1 : null,
    previous: page > 1 ? Math.min(page - 1, lastPage) : null,
    pages: Array.from({ length: end - start + 1 }, (_, index) => start + index),
    next: page < lastPage ? page + 1 : null,
    last: page < lastPage ? lastPage : null,
  }
}
