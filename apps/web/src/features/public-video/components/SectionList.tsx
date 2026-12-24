'use client'

import { useEffect, useEffectEvent, useRef } from 'react'
import { formatTimestamp } from '@/lib/format-timestamp'
import { type ActiveSection, useWatch } from '../hooks/useWatch'
import { formatSectionLength } from '../model/video-detail'
import { SeekLink } from './SeekLink'

/** 사용자가 휠·터치로 막 움직였으면 이 시간 동안 재생을 따라 스크롤하지 않는다 */
const USER_SCROLL_PAUSE_MS = 4000
/** 이만큼 안쪽에 있으면 이미 보이는 것으로 친다 */
const VISIBLE_EDGE_PX = 8
const WINDOW_BOTTOM_EDGE_PX = 40
/** 따라 스크롤한 항목을 상자·창 위에서 이 비율만큼 내려 둔다 */
const SCROLL_LEAD_RATIO = 0.18
const WINDOW_LEAD_RATIO = 0.2
const WINDOW_LEAD_MAX_PX = 140
/** 화면 폭의 이 비율보다 넓은 sticky 요소(좁은 화면의 플레이어)만 비킨다 */
const STICKY_WIDTH_RATIO = 0.6
const SCROLL_OVERFLOW_SLACK_PX = 4

/**
 * 시간대별 상세 목록(제목 아래 스크롤 상자): 지금 구간 강조, 칸 미리 읽기 표시, ?t= 구간의 "공유된 시점" 표시.
 * 재생 중 지금 구간이 바뀌면 목록 상자 안에서(좁은 화면은 창에서 sticky 플레이어만큼 비켜) 보이게 스크롤한다.
 * 칸을 미리 읽으면 그 구간을 목록 상자 안에서만 보이게 하고, 끝나면 따라가는 재생 중일 때 지금 구간으로 돌아간다
 */
export function SectionList() {
  const { timeline, active, peekIndex, sharedIndex, isFollowing, isPlaying } = useWatch()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const lastUserScrollAtRef = useRef(0)
  const previousPeekRef = useRef<number | null>(null)

  useEffect(() => {
    function markUserScroll() {
      lastUserScrollAtRef.current = Date.now()
    }
    window.addEventListener('wheel', markUserScroll, { passive: true })
    window.addEventListener('touchmove', markUserScroll, { passive: true })
    return () => {
      window.removeEventListener('wheel', markUserScroll)
      window.removeEventListener('touchmove', markUserScroll)
    }
  }, [])

  // 따라가기 여부는 구간이 바뀔 때만 본다(체크박스를 바꾼 것만으로 스크롤하지 않는다)
  const followActive = useEffectEvent((changed: ActiveSection) => {
    const scroller = scrollerRef.current
    if (changed.index === null || changed.reason === 'quiet' || scroller === null) return
    const isForced = changed.reason !== 'play'
    const isUserScrolling = Date.now() - lastUserScrollAtRef.current < USER_SCROLL_PAUSE_MS
    // 목록 상자 안에서 미리 읽는 동안은 재생을 따라가지 않는다(끝나면 followPeek가 돌아온다). 좁은 화면은 창에서 계속 따라간다
    const isPeekingInBox = peekIndex !== null && isInnerScrollBox(scroller)
    if (!isForced && (!isFollowing || isUserScrolling || isPeekingInBox)) return
    const item = findSectionItem(scroller, changed.index)
    if (item === null) return
    // 공유 시점으로 열 때는 페이지 자체를 내리지 않고 목록 상자 안에서만 맞춘다
    followSection(item, scroller, isForced, changed.reason !== 'shared')
  })

  useEffect(() => {
    followActive(active)
  }, [active])

  // 미리 읽기는 창을 움직이지 않고 목록 상자 안에서만, 이미 보이면 그대로 둔다
  const followPeek = useEffectEvent((index: number | null) => {
    const scroller = scrollerRef.current
    const wasPeeking = previousPeekRef.current !== null
    previousPeekRef.current = index
    if (scroller === null) return
    // 앞선 미리 읽기의 smooth 스크롤이 옛 목적지까지 이어지지 않게 지금 위치에서 멈춘다(필요하면 아래에서 새로 시작).
    // 첫 렌더(미리 읽기 전)에는 멈추지 않아 공유 시점으로 맞추는 스크롤을 지킨다
    if (wasPeeking) scroller.scrollTo({ top: scroller.scrollTop })
    if (index !== null) {
      scrollSectionIntoBox(scroller, index)
      return
    }
    const isUserScrolling = Date.now() - lastUserScrollAtRef.current < USER_SCROLL_PAUSE_MS
    if (!isFollowing || !isPlaying || isUserScrolling || active.index === null) return
    scrollSectionIntoBox(scroller, active.index)
  })

  useEffect(() => {
    followPeek(peekIndex)
  }, [peekIndex])

  return (
    <div
      ref={scrollerRef}
      className="absolute inset-x-0 top-[46px] bottom-0 overflow-y-auto overscroll-contain [scrollbar-color:#55575c_transparent] [scrollbar-width:thin] max-lg:static"
    >
      <ol className="m-0 list-none p-0">
        {timeline.sections.map((section, index) => {
          const isLengthKnown = index < timeline.sections.length - 1 || !timeline.isProvisional
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: 구간은 시각순 고정 목록이고 같은 시각 구간이 겹칠 수 있다
              key={index}
              data-section={index}
              className="border-[#44464b] border-b"
            >
              <SeekLink
                startSec={section.startSec}
                aria-current={active.index === index ? 'time' : undefined}
                // 지금 구간은 미리 읽기가 겹쳐도 지금 구간 모양(주홍 막대)을 지킨다
                data-peek={peekIndex === index && active.index !== index ? '' : undefined}
                className="group grid grid-cols-[64px_minmax(0,1fr)] gap-2 py-2.5 pr-2 text-[15px] leading-normal transition-[padding] duration-150 data-peek:pl-3 data-peek:shadow-[inset_3px_0_0_var(--color-on-stage-mute)] aria-[current=time]:bg-stage-2 aria-[current=time]:pl-4 aria-[current=time]:shadow-[inset_6px_0_0_var(--color-accent)]"
              >
                <span className="font-extrabold font-num text-[20px] text-on-stage-mute tabular-nums leading-[1.1] group-hover:text-accent group-aria-[current=time]:text-accent">
                  {formatTimestamp(section.startSec)}
                  {isLengthKnown && (
                    <small className="mt-[3px] block font-body font-bold text-[11px]">
                      {formatSectionLength(section.endSec - section.startSec)}
                    </small>
                  )}
                  {sharedIndex === index && (
                    <small className="mt-1 block w-max bg-accent px-1 font-black font-body text-[10px] text-on-accent">
                      공유된 시점
                    </small>
                  )}
                </span>
                <span className="group-aria-[current=time]:font-extrabold group-aria-[current=time]:text-white">
                  {section.content}
                </span>
              </SeekLink>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** 목록 상자 안에서만 보이게 맞춘다(창은 움직이지 않고, 이미 보이면 그대로) */
function scrollSectionIntoBox(scroller: HTMLElement, index: number) {
  const item = findSectionItem(scroller, index)
  if (item !== null) followSection(item, scroller, false, false)
}

function findSectionItem(scroller: HTMLElement, index: number): HTMLElement | null {
  return scroller.querySelector<HTMLElement>(`[data-section="${index}"]`)
}

/** 목록 상자가 스스로 스크롤하면(넓은 화면) 상자 안에서, 아니면(좁은 화면) canScrollWindow일 때 창에서 맞춘다 */
function followSection(
  item: HTMLElement,
  scroller: HTMLElement,
  isForced: boolean,
  canScrollWindow: boolean,
) {
  const itemBox = item.getBoundingClientRect()
  if (isInnerScrollBox(scroller)) {
    const box = scroller.getBoundingClientRect()
    const isVisible =
      itemBox.top >= box.top + VISIBLE_EDGE_PX && itemBox.bottom <= box.bottom - VISIBLE_EDGE_PX
    if (isVisible && !isForced) return
    const top = scroller.scrollTop + (itemBox.top - box.top) - box.height * SCROLL_LEAD_RATIO
    scroller.scrollTo({ top, behavior: 'smooth' })
    return
  }
  if (!canScrollWindow) return
  const stickyBottom = measureStickyBottom()
  const isVisible =
    itemBox.top >= stickyBottom + VISIBLE_EDGE_PX &&
    itemBox.bottom <= window.innerHeight - WINDOW_BOTTOM_EDGE_PX
  if (isVisible && !isForced) return
  const lead = Math.min(WINDOW_LEAD_MAX_PX, (window.innerHeight - stickyBottom) * WINDOW_LEAD_RATIO)
  window.scrollTo({ top: window.scrollY + itemBox.top - stickyBottom - lead, behavior: 'smooth' })
}

function isInnerScrollBox(scroller: HTMLElement): boolean {
  const hasOverflow = scroller.scrollHeight > scroller.clientHeight + SCROLL_OVERFLOW_SLACK_PX
  return hasOverflow && getComputedStyle(scroller).overflowY !== 'visible'
}

/** 화면 위에 붙어 있는 넓은 sticky 요소(좁은 화면의 플레이어) 아래 끝 */
function measureStickyBottom(): number {
  let bottom = 0
  for (const element of document.querySelectorAll('[data-sticky-top]')) {
    const box = element.getBoundingClientRect()
    const isWideSticky =
      getComputedStyle(element).position === 'sticky' &&
      box.width > window.innerWidth * STICKY_WIDTH_RATIO
    if (isWideSticky) bottom = Math.max(bottom, box.bottom)
  }
  return bottom
}
