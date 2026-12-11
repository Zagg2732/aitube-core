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
}

/** 같은 화면의 목록을 쿼리(?decision=·?status=)로 거르는 링크 탭. 현재 탭은 aria-current=page */
export function FilterTabs({ label, tabs }: FilterTabsProps) {
  return (
    <nav aria-label={label} className="flex gap-2">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.isCurrent ? 'page' : undefined}
          className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm aria-[current=page]:bg-zinc-900 aria-[current=page]:text-white dark:border-zinc-700 dark:aria-[current=page]:bg-zinc-100 dark:aria-[current=page]:text-zinc-900"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
