import type { PublicVideoCategory } from '@aitube/contracts'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { CATEGORY_NAMES, MAIN_CATEGORY } from '../model/category'

interface CategoryBadgeProps {
  category: PublicVideoCategory
  /** 놓이는 바탕: 숯색 무대(stage) 또는 지면(paper) */
  surface: 'stage' | 'paper'
  /** 분류 화면 링크. 없으면(무대 배지, 탭에 없는 ETC) 이름만 */
  href?: string
}

interface BadgeElementProps {
  href: string | undefined
  surface: CategoryBadgeProps['surface']
  className: string
  children: ReactNode
}

/** 분류 배지. 메인 분류는 주홍 네모 + 글자, 그 밖 분류는 테두리 상자. 호버 모양은 링크([href])에만 준다 */
export function CategoryBadge({ category, surface, href }: CategoryBadgeProps) {
  if (category === MAIN_CATEGORY) {
    return (
      <BadgeElement
        href={href}
        surface={surface}
        className="inline-flex items-center gap-1.5 whitespace-nowrap font-black text-[12px] leading-[1.45] before:size-[7px] before:bg-accent before:content-[''] data-[surface=paper]:text-accent-ink data-[surface=stage]:text-accent [&[href]]:hover:underline [&[href]]:hover:underline-offset-4"
      >
        {CATEGORY_NAMES[category]}
      </BadgeElement>
    )
  }
  return (
    <BadgeElement
      href={href}
      surface={surface}
      className="inline-flex items-center whitespace-nowrap border-2 px-[7px] font-black text-[12px] leading-[1.45] data-[surface=paper]:border-ink data-[surface=stage]:border-on-stage-mute data-[surface=paper]:bg-card data-[surface=paper]:text-ink data-[surface=stage]:text-on-stage [&[href]]:hover:bg-ink [&[href]]:hover:text-paper"
    >
      {CATEGORY_NAMES[category]}
    </BadgeElement>
  )
}

/** 링크가 있으면 a, 없으면 span */
function BadgeElement({ href, surface, className, children }: BadgeElementProps) {
  if (href === undefined) {
    return (
      <span data-surface={surface} className={className}>
        {children}
      </span>
    )
  }
  return (
    <Link href={href} data-surface={surface} className={className}>
      {children}
    </Link>
  )
}
