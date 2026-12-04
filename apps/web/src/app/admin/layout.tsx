import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'aitube 어드민',
  robots: { index: false },
}

const UPCOMING = ['승인 검토', '알림', '통계']

export default function AdminLayout({ children }: LayoutProps<'/admin'>) {
  return (
    <div className="flex flex-1">
      <aside className="w-48 shrink-0 border-r border-zinc-200 p-4 dark:border-zinc-800">
        <p className="mb-4 font-semibold">aitube 어드민</p>
        <nav className="flex flex-col gap-1 text-sm">
          <Link
            href="/admin/discovery"
            className="rounded-md bg-zinc-100 px-3 py-2 font-medium dark:bg-zinc-800"
          >
            채널 발굴
          </Link>
          {UPCOMING.map((label) => (
            <span key={label} className="flex justify-between px-3 py-2 text-zinc-400">
              {label}
              <span className="text-xs">예정</span>
            </span>
          ))}
        </nav>
      </aside>
      <main className="flex-1 p-8">{children}</main>
    </div>
  )
}
