import Link from 'next/link'
import { CATEGORY_NAMES, CATEGORY_TABS, MAIN_CATEGORY, type TabCategory } from '../model/category'
import { toFeedHref } from '../model/feed-page'
import { CategoryTabList } from './CategoryTabList'

interface CategoryStripProps {
  /** 지금 분류. 모르는 분류 화면이면 null(칠한 칸 없음) */
  current: TabCategory | null
}

interface CategoryTabProps {
  category: TabCategory
  isCurrent: boolean
}

/** 머리줄 아래 분류 띠: 메인 칸 │ 나머지 분류. 지금 분류 칸은 숯색으로 칠해 아래 무대와 잇는다 */
export function CategoryStrip({ current }: CategoryStripProps) {
  const otherTabs = CATEGORY_TABS.filter((category) => category !== MAIN_CATEGORY)
  return (
    <nav aria-label="영상 분류" className="shadow-[inset_0_-1px_0_var(--color-rule)]">
      <CategoryTabList current={current}>
        <li className="flex flex-none max-sm:snap-start">
          <Link
            href={toFeedHref(MAIN_CATEGORY)}
            aria-current={current === MAIN_CATEGORY ? 'page' : undefined}
            className="group flex flex-col justify-end gap-1.5 pt-2.5 pr-6 pb-3 not-aria-[current=page]:hover:bg-grey not-aria-[current=page]:hover:text-accent-ink aria-[current=page]:-ml-4 aria-[current=page]:bg-stage aria-[current=page]:pl-4 aria-[current=page]:text-on-stage max-lg:min-w-[120px] max-sm:pt-2 max-sm:pr-3.5 max-sm:pb-2.5"
          >
            <span className="font-black text-[11px] text-accent-ink group-aria-[current=page]:text-accent">
              메인
            </span>
            <span className="font-black text-[24px] leading-[1.25] tracking-[-0.045em] max-sm:text-[18px]">
              {CATEGORY_NAMES[MAIN_CATEGORY]}
            </span>
          </Link>
        </li>
        <li
          aria-hidden="true"
          className="mt-2.5 mb-3 ml-6 w-0 flex-none self-stretch border-bar border-l-4 max-sm:ml-2 [&+li>a]:border-l-0 [&+li>a]:pl-5"
        />
        {otherTabs.map((category) => (
          <CategoryTab key={category} category={category} isCurrent={category === current} />
        ))}
      </CategoryTabList>
    </nav>
  )
}

function CategoryTab({ category, isCurrent }: CategoryTabProps) {
  return (
    <li className="flex flex-none max-sm:snap-start">
      <Link
        href={toFeedHref(category)}
        aria-current={isCurrent ? 'page' : undefined}
        className="flex max-w-[200px] flex-col justify-end border-rule border-l px-4 pt-2.5 pb-3 font-black text-[16px] leading-[1.25] tracking-[-0.02em] not-aria-[current=page]:hover:bg-grey not-aria-[current=page]:hover:text-accent-ink aria-[current=page]:border-l-stage aria-[current=page]:bg-stage aria-[current=page]:text-on-stage max-lg:min-w-[120px] max-sm:min-w-[108px] max-sm:px-3 max-sm:pt-2 max-sm:pb-2.5 max-sm:text-[13px]"
      >
        {CATEGORY_NAMES[category]}
      </Link>
    </li>
  )
}
