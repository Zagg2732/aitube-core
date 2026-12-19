'use client'

import { useWatch } from '../hooks/useWatch'
import { formatSectionLength, toWatchEstimate } from '../model/video-detail'

const PERCENT = 100
const UNKNOWN_LENGTH = '확인 중'

/** 예상 시청 시간: 전체(영상 길이)와 핵심만(장면 길이 합·비율), 비율 막대. 길이를 모르면 "확인 중", 핵심 장면이 없으면 그리지 않는다 */
export function WatchEstimateMeter() {
  const { keyScenes, durationSec } = useWatch()
  if (keyScenes.length === 0) return null
  const estimate = toWatchEstimate(keyScenes, durationSec)
  return (
    <div className="col-start-2 row-start-1 min-w-0 max-lg:col-span-full max-lg:row-start-2">
      <dl className="m-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 font-extrabold text-[13px] text-on-stage-mute">
        <dt>예상 시청 · 전체</dt>
        <dd className="m-0 mr-3 font-extrabold font-num text-[22px] text-on-stage">
          {estimate === null ? UNKNOWN_LENGTH : formatSectionLength(estimate.fullSec)}
        </dd>
        <dt>핵심만</dt>
        <dd className="m-0 mr-3 font-extrabold font-num text-[22px] text-on-stage">
          {estimate === null ? UNKNOWN_LENGTH : formatSectionLength(estimate.keySec)}
          {estimate !== null && (
            <span className="ml-1.5 text-[15px] text-accent">
              {Math.round(estimate.keyPercent)}%
            </span>
          )}
        </dd>
      </dl>
      <div aria-hidden="true" className="mt-1.5 h-1 bg-[#4a4c52]">
        <i
          style={{ width: `${Math.min(PERCENT, estimate?.keyPercent ?? 0)}%` }}
          className="block h-full bg-accent"
        />
      </div>
    </div>
  )
}
