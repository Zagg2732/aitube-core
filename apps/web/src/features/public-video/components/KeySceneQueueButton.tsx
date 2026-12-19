'use client'

import { useWatch } from '../hooks/useWatch'

/**
 * "핵심 장면만 이어보기"(장면 수) ↔ "이어보기 멈추기" 단추. 핵심 장면이 없으면 그리지 않고,
 * 플레이어를 붙이지 못했으면 누를 수 없다
 */
export function KeySceneQueueButton() {
  const { keyScenes, queue, failureMessage, startQueue, stopQueue } = useWatch()
  if (keyScenes.length === 0) return null
  const isPlaying = queue.status === 'playing'
  return (
    <button
      type="button"
      disabled={failureMessage !== null}
      data-on={isPlaying ? '' : undefined}
      onClick={isPlaying ? stopQueue : startQueue}
      className="col-start-1 row-start-1 inline-flex cursor-pointer items-baseline gap-2 whitespace-nowrap border-2 border-accent bg-accent px-4 py-2.5 font-black text-[15px] text-on-accent hover:border-on-stage hover:bg-on-stage disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-accent disabled:hover:bg-accent data-on:bg-transparent data-on:text-accent data-on:hover:bg-transparent"
    >
      {isPlaying ? '이어보기 멈추기' : '핵심 장면만 이어보기'}
      <span className="text-[17px]">{keyScenes.length}</span>
    </button>
  )
}
