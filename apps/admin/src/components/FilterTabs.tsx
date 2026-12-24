import Link from 'next/link'

interface FilterTab {
  key: string
  href: string
  label: string
  isCurrent: boolean
}

interface FilterTabsProps {
  /** 한 화면에 nav가 여럿이라 각 nav의 접근 이름을 둔다 */
  label: string
  tabs: readonly FilterTab[]
  /**
   * 현재 탭의 aria-current 값. 기본 page(탭 링크가 지금 보는 화면 그대로일 때). 탭이 조건만 고르고 다른 쪽(예: 1쪽)으로
   * 이동하는 링크면 true(선택된 항목)로 두어 실제 현재 쪽 표시와 구분한다(W14)
   */
  current?: 'page' | 'true'
}

/** 같은 화면의 목록을 쿼리로 거르는 링크 탭 */
export function FilterTabs({ label, tabs, current = 'page' }: FilterTabsProps) {
  return (
    <nav aria-label={label} className="flex gap-2">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.isCurrent ? current : undefined}
          className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 aria-[current]:bg-zinc-900 aria-[current]:text-white dark:aria-[current]:bg-zinc-100 dark:aria-[current]:text-zinc-900"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
