'use client'

import type { PublicSummaryScene } from '@aitube/contracts'
import { formatTimestamp } from '@/lib/format-timestamp'
import { useWatch } from '../hooks/useWatch'
import { SeekLink } from './SeekLink'

interface KeySceneLinkProps {
  scene: PublicSummaryScene
}

/** "이런 분께 추천"의 장면 하나: 누르면 그 시각부터 재생하고, 이어보기가 이 장면을 재생 중이면 강조한다 */
export function KeySceneLink({ scene }: KeySceneLinkProps) {
  const { queueScene } = useWatch()
  return (
    <SeekLink
      startSec={scene.startSec}
      data-on={queueScene?.startSec === scene.startSec ? '' : undefined}
      className="group grid grid-cols-[84px_minmax(0,1fr)] items-baseline gap-2 border-2 border-ink px-3 py-2 hover:bg-ink hover:text-paper data-on:border-accent data-on:bg-accent data-on:text-on-accent max-sm:grid-cols-[64px_minmax(0,1fr)]"
    >
      <span className="font-extrabold font-num text-[20px] text-accent-ink tabular-nums leading-none group-hover:text-accent group-data-on:text-on-accent">
        {formatTimestamp(scene.startSec)}
      </span>
      <span className="font-bold text-[14px] leading-[1.45]">{scene.description}</span>
    </SeekLink>
  )
}
