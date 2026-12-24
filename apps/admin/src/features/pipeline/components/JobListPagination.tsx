import Link from 'next/link'
import { buildJobPageNav, type JobListQuery, toJobListSearch } from '../model/job-list-query'

interface JobListPaginationProps {
  query: JobListQuery
  total: number
}

/** 목록 아래 쪽 이동 링크(처음·이전·현재 주변 번호·다음·마지막). 필터·정렬·쪽 크기는 그대로 둔다. 이동할 쪽이 없으면 그리지 않는다 */
export function JobListPagination({ query, total }: JobListPaginationProps) {
  const nav = buildJobPageNav(query.page, total, query.size)
  if (nav === null) return null

  const linkClass =
    'rounded-md border border-zinc-300 px-2.5 py-1 text-sm aria-[current=page]:bg-zinc-900 aria-[current=page]:text-white dark:border-zinc-700 dark:aria-[current=page]:bg-zinc-100 dark:aria-[current=page]:text-zinc-900'
  return (
    <nav aria-label="쪽 이동" className="flex flex-wrap gap-2">
      {nav.first !== null && (
        <Link href={toPageHref(query, nav.first)} className={linkClass}>
          처음
        </Link>
      )}
      {nav.previous !== null && (
        <Link href={toPageHref(query, nav.previous)} className={linkClass}>
          이전
        </Link>
      )}
      {nav.pages.map((page) => (
        <Link
          key={page}
          href={toPageHref(query, page)}
          aria-current={page === query.page ? 'page' : undefined}
          className={linkClass}
        >
          {page}
        </Link>
      ))}
      {nav.next !== null && (
        <Link href={toPageHref(query, nav.next)} className={linkClass}>
          다음
        </Link>
      )}
      {nav.last !== null && (
        <Link href={toPageHref(query, nav.last)} className={linkClass}>
          마지막
        </Link>
      )}
    </nav>
  )
}

function toPageHref(query: JobListQuery, page: number): string {
  return toJobListSearch({ ...query, page })
}
