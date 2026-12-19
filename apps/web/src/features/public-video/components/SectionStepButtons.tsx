'use client'

import { useEffect, useEffectEvent, useState } from 'react'
import { useWatch } from '../hooks/useWatch'
import { findNextSectionStart, findPreviousSectionStart } from '../model/video-detail'

type StepDirection = 'previous' | 'next'

interface StepButtonProps {
  direction: StepDirection
  isHit: boolean
  onStep: (direction: StepDirection) => void
}

const HIT_FLASH_MS = 220
/** 자판 배열과 한글 입력 상태에 상관없이 같은 자리 키로 받는다 */
const STEP_KEY_CODES: Record<string, StepDirection> = { KeyJ: 'previous', KeyK: 'next' }
const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable="true"]'

/** 이전·다음 구간으로 옮기는 J/K 단추와 단축키. 입력칸에 포커스가 있으면 단축키를 무시한다. 좁은 화면에서는 숨긴다 */
export function SectionStepButtons() {
  const { timeline, currentSec, seekTo } = useWatch()
  const [hitDirection, setHitDirection] = useState<StepDirection | null>(null)

  function stepSection(direction: StepDirection) {
    const target =
      direction === 'previous'
        ? findPreviousSectionStart(timeline, currentSec)
        : findNextSectionStart(timeline, currentSec)
    if (target !== null) seekTo(target, false)
  }

  const stepByKey = useEffectEvent((event: KeyboardEvent) => {
    const direction = STEP_KEY_CODES[event.code]
    if (direction === undefined || isIgnoredKeyEvent(event)) return
    event.preventDefault()
    stepSection(direction)
    setHitDirection(direction)
    window.setTimeout(() => setHitDirection(null), HIT_FLASH_MS)
  })

  useEffect(() => {
    document.addEventListener('keydown', stepByKey)
    return () => document.removeEventListener('keydown', stepByKey)
  }, [])

  return (
    <div className="flex items-stretch justify-end gap-2 border-[#4a4c52] border-t pt-4 [grid-area:ctrl] mt-2 max-sm:hidden">
      <StepButton direction="previous" isHit={hitDirection === 'previous'} onStep={stepSection} />
      <StepButton direction="next" isHit={hitDirection === 'next'} onStep={stepSection} />
    </div>
  )
}

function StepButton({ direction, isHit, onStep }: StepButtonProps) {
  const shortcut = direction === 'previous' ? 'J' : 'K'
  return (
    <button
      type="button"
      aria-keyshortcuts={shortcut}
      data-hit={isHit ? '' : undefined}
      onClick={() => onStep(direction)}
      className="min-w-11 cursor-pointer border-2 border-[#5c5e63] bg-transparent px-2 py-1.5 font-extrabold font-num text-[17px] text-on-stage leading-none hover:border-accent hover:text-accent data-hit:border-accent data-hit:text-accent"
    >
      {shortcut}
      <small className="mt-[3px] block font-body font-bold text-[10px] text-on-stage-mute">
        {direction === 'previous' ? '이전 구간' : '다음 구간'}
      </small>
    </button>
  )
}

function isIgnoredKeyEvent(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return true
  return event.target instanceof Element && event.target.closest(TEXT_ENTRY_SELECTOR) !== null
}
