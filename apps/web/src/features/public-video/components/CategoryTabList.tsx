'use client'

import { type ReactNode, useEffect, useRef } from 'react'
import type { TabCategory } from '../model/category'

interface CategoryTabListProps {
  current: TabCategory | null
  children: ReactNode
}

/** 분류 띠 목록. 좁은 화면에서 띠가 가로로 넘치면 지금 분류 칸이 보이게 스크롤한다 */
export function CategoryTabList({ current, children }: CategoryTabListProps) {
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    if (current === null) return
    const currentTab = listRef.current?.querySelector('[aria-current="page"]')
    currentTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current])

  return (
    <ul
      ref={listRef}
      className="mx-auto my-0 flex max-w-page list-none items-stretch overflow-x-auto px-gutter pt-4 [scrollbar-width:none] max-sm:snap-x max-sm:snap-proximity max-sm:pt-2 [&::-webkit-scrollbar]:hidden"
    >
      {children}
    </ul>
  )
}
