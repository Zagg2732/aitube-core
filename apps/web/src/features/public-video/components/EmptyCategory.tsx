import Link from 'next/link'
import type { ReactNode } from 'react'
import { CATEGORY_NAMES, CATEGORY_TABS, type TabCategory } from '../model/category'
import { toFeedHref } from '../model/feed-page'

interface EmptyCategoryProps {
  heading: string
  guide: string
  /** 링크에서 뺄 지금 분류. 모르는 분류 화면이면 null(모든 탭 분류) */
  current: TabCategory | null
  /** 안내 위에 둘 내용(빈 다음 쪽의 "처음으로") */
  children?: ReactNode
}

export function EmptyCategory({ heading, guide, current, children }: EmptyCategoryProps) {
  const otherCategories = CATEGORY_TABS.filter((category) => category !== current)
  return (
    <section
      aria-labelledby="feed-title"
      className="mx-auto max-w-page px-gutter pt-16 max-sm:pt-10"
    >
      <h2 id="feed-title" className="sr-only">
        영상 목록
      </h2>
      {children}
      <div className="mt-10 grid grid-cols-[auto_minmax(0,1fr)] gap-10 border-bar border-t-6 py-10 max-sm:grid-cols-1 max-sm:gap-2">
        <p
          aria-hidden="true"
          className="m-0 font-extrabold font-num text-[clamp(120px,14vw,200px)] text-accent leading-[0.8]"
        >
          0
        </p>
        <div>
          <p
            role="status"
            className="mt-0 mb-2 font-black text-[clamp(24px,2.8vw,38px)] leading-[1.2] tracking-[-0.04em]"
          >
            {heading}
          </p>
          <p className="mt-0 mb-4">{guide}</p>
          <p className="m-0 flex flex-wrap gap-2">
            {otherCategories.map((category) => (
              <Link
                key={category}
                href={toFeedHref(category)}
                className="border-2 border-ink px-3.5 py-1.5 font-black hover:bg-ink hover:text-paper"
              >
                {CATEGORY_NAMES[category]}
              </Link>
            ))}
          </p>
        </div>
      </div>
    </section>
  )
}
