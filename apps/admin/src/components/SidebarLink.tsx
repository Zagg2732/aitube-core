import Link from 'next/link'

type SidebarCurrent = 'page' | 'true' | undefined

interface SidebarLinkProps {
  href: string
  label: string
  /** page = 이 항목 경로, true = 이 항목에 속한 하위 경로. 없으면 현재 위치가 아니다 */
  current: SidebarCurrent
}

/** 관리자 사이드바 메뉴 항목. 현재 위치는 aria-current로 표시하고 그 값으로 강조한다 */
export function SidebarLink({ href, label, current }: SidebarLinkProps) {
  return (
    <Link
      href={href}
      aria-current={current}
      className="rounded-md px-3 py-2 aria-[current]:bg-zinc-100 aria-[current]:font-medium dark:aria-[current]:bg-zinc-800"
    >
      {label}
    </Link>
  )
}
