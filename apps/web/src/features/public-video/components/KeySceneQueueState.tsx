'use client'

import { formatTimestamp } from '@/lib/format-timestamp'
import { type QueueState, useWatch } from '../hooks/useWatch'
import type { KeyScene } from '../model/video-detail'

/** 이어보기 진행 줄: "장면 i / n · 시각 · 설명", 다 보면 끝 안내. 비어 있으면 화면에서만 빠지고 알림 영역은 남는다 */
export function KeySceneQueueState() {
  const { keyScenes, queue } = useWatch()
  return (
    <p
      role="status"
      aria-live="polite"
      className="col-span-full m-0 min-h-[1.5em] font-extrabold text-[14px] text-accent empty:sr-only"
    >
      {formatQueueState(queue, keyScenes)}
    </p>
  )
}

function formatQueueState(queue: QueueState, keyScenes: KeyScene[]): string {
  if (queue.status === 'finished') return `핵심 장면 ${keyScenes.length}개를 모두 봤습니다.`
  if (queue.status === 'idle') return ''
  const scene = keyScenes[queue.index]
  if (scene === undefined) return ''
  const range = `${formatTimestamp(scene.startSec)}–${formatTimestamp(scene.endSec)}`
  return `장면 ${queue.index + 1} / ${keyScenes.length} · ${range} · ${scene.description}`
}
