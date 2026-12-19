import Link from 'next/link'
import { CATEGORY_NAMES, CATEGORY_TABS, MAIN_CATEGORY, type TabCategory } from '../model/category'
import { toFeedHref } from '../model/feed-page'
import { CategoryTabList } from './CategoryTabList'

interface CategoryStripProps {
  /** 지금 분류 화면. 분류 화면이 아니면(모르는 분류·상세) null(칠한 칸 없음) */
  current: TabCategory | null
  /** 상세에서 보는 영상의 분류. 그 칸 아래에 주홍 줄만 긋는다(그 분류 화면은 아니므로 aria-current 없음) */
  videoCategory?: TabCategory | null
}

interface CategoryTabProps {
  category: TabCategory
  isCurrent: boolean
  isVideoCategory: boolean
}

/** 머리줄 아래 분류 띠: 메인 칸 │ 나머지 분류. 지금 분류 칸은 숯색으로 칠해 아래 무대와 잇는다 */
export function CategoryStrip({ current, videoCategory = null }: CategoryStripProps) {
  const otherTabs = CATEGORY_TABS.filter((category) => category !== MAIN_CATEGORY)
  const isMainVideoCategory = videoCategory === MAIN_CATEGORY
  return (
    <nav aria-label="영상 분류" className="shadow-[inset_0_-1px_0_var(--color-rule)]">
      <CategoryTabList current={current ?? videoCategory}>
        <li className="flex flex-none max-sm:snap-start">
          <Link
            href={toFeedHref(MAIN_CATEGORY)}
            aria-current={current === MAIN_CATEGORY ? 'page' : undefined}
            data-video-category={isMainVideoCategory ? '' : undefined}
            className="group flex flex-col justify-end gap-1.5 pt-2.5 pr-6 pb-3 not-aria-[current=page]:hover:bg-grey not-aria-[current=page]:hover:text-accent-ink aria-[current=page]:-ml-4 aria-[current=page]:bg-stage aria-[current=page]:pl-4 aria-[current=page]:text-on-stage data-video-category:shadow-[inset_0_-6px_0_var(--color-accent)] max-lg:min-w-[120px] max-sm:pt-2 max-sm:pr-3.5 max-sm:pb-2.5"
          >
            <span className="font-black text-[11px] text-accent-ink group-aria-[current=page]:text-accent">
              메인
            </span>
            <span className="font-black text-[24px] leading-[1.25] tracking-[-0.045em] max-sm:text-[18px]">
              {CATEGORY_NAMES[MAIN_CATEGORY]}
            </span>
            {isMainVideoCategory && <VideoCategoryNote />}
          </Link>
        </li>
        <li
          aria-hidden="true"
          className="mt-2.5 mb-3 ml-6 w-0 flex-none self-stretch border-bar border-l-4 max-sm:ml-2 [&+li>a]:border-l-0 [&+li>a]:pl-5"
        />
        {otherTabs.map((category) => (
          <CategoryTab
            key={category}
            category={category}
            isCurrent={category === current}
            isVideoCategory={category === videoCategory}
          />
        ))}
      </CategoryTabList>
    </nav>
  )
}

function CategoryTab({ category, isCurrent, isVideoCategory }: CategoryTabProps) {
  return (
    <li className="flex flex-none max-sm:snap-start">
      <Link
        href={toFeedHref(category)}
        aria-current={isCurrent ? 'page' : undefined}
        data-video-category={isVideoCategory ? '' : undefined}
        className="flex max-w-[200px] flex-col justify-end border-rule border-l px-4 pt-2.5 pb-3 font-black text-[16px] leading-[1.25] tracking-[-0.02em] not-aria-[current=page]:hover:bg-grey not-aria-[current=page]:hover:text-accent-ink aria-[current=page]:border-l-stage aria-[current=page]:bg-stage aria-[current=page]:text-on-stage data-video-category:shadow-[inset_0_-6px_0_var(--color-accent)] max-lg:min-w-[120px] max-sm:min-w-[108px] max-sm:px-3 max-sm:pt-2 max-sm:pb-2.5 max-sm:text-[13px]"
      >
        {CATEGORY_NAMES[category]}
        {isVideoCategory && <VideoCategoryNote />}
      </Link>
    </li>
  )
}

function VideoCategoryNote() {
  return <span className="sr-only">(지금 보는 영상의 분류)</span>
}
