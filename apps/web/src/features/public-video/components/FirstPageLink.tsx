import Link from 'next/link'
import type { TabCategory } from '../model/category'
import { toFeedHref } from '../model/feed-page'

interface FirstPageLinkProps {
  category: TabCategory
  children: string
}

/** 같은 분류의 첫 쪽으로 돌아가는 링크(다음 쪽 위 "처음으로", 잘못된 커서 안내의 "첫 쪽으로") */
export function FirstPageLink({ category, children }: FirstPageLinkProps) {
  return (
    <Link
      href={toFeedHref(category)}
      className="inline-block border-2 border-ink px-3.5 py-1.5 font-black hover:bg-ink hover:text-paper"
    >
      {children}
    </Link>
  )
}
