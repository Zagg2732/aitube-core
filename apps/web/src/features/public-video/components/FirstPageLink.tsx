import Link from 'next/link'
import { FEED_HOME_PATH } from '../model/feed-page'

interface FirstPageLinkProps {
  children: string
}

/** 피드 첫 쪽으로 돌아가는 링크(다음 쪽 위 "처음으로", 잘못된 커서 안내의 "첫 쪽으로") */
export function FirstPageLink({ children }: FirstPageLinkProps) {
  return (
    <Link
      href={FEED_HOME_PATH}
      className="inline-block border-2 border-ink px-3.5 py-1.5 font-black hover:bg-ink hover:text-paper"
    >
      {children}
    </Link>
  )
}
