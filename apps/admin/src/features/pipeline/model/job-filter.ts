import type { AdminJobFilter } from '@aitube/contracts'

interface JobFilterTab {
  filter: AdminJobFilter
  label: string
}

/** 탭 순서 고정(전체가 기본·첫 탭) */
export const JOB_FILTER_TABS: readonly JobFilterTab[] = [
  { filter: 'all', label: '전체' },
  { filter: 'active', label: '진행 중' },
  { filter: 'failed', label: '실패' },
]

/** `?status=` 값을 필터로 해석한다. 없거나 잘못된 값(배열 포함)은 전체 */
export function parseJobFilter(value: string | string[] | undefined): AdminJobFilter {
  return JOB_FILTER_TABS.some((tab) => tab.filter === value) ? (value as AdminJobFilter) : 'all'
}

export function toJobFilterHref(filter: AdminJobFilter): string {
  return `?status=${filter}`
}
