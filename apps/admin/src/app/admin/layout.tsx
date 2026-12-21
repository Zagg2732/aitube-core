import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'aitube 어드민',
  robots: { index: false },
}

/** /admin 전체: 검색 노출 차단만 둔다. 인증이 필요한 화면은 (protected) 그룹 레이아웃이 감싼다 */
export default function AdminLayout({ children }: LayoutProps<'/admin'>) {
  return <div className="flex flex-1">{children}</div>
}
