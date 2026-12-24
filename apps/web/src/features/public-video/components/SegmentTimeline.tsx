'use client'

import { formatTimestamp } from '@/lib/format-timestamp'
import { useWatch, type WatchState } from '../hooks/useWatch'
import { formatSectionLength } from '../model/video-detail'

interface Readout {
  label: string
  timeSec: number
  text: string
  isPeek: boolean
}

/** 타임라인 길이에서 이 비율보다 넓은 칸에만 시작 시각을 쓴다 */
const WIDE_SEGMENT_RATIO = 0.085
const PERCENT = 100
/** 공유 시점으로 연 뒤 재생 전, 시각이 시작 시각에서 이만큼 안이면 "공유된 시점부터"라고 쓴다 */
const SHARED_START_TOLERANCE_SEC = 1

/**
 * 칸 타임라인: 칸 하나 = 상세 한 구간(폭 = 구간 길이), 재생 위치 선, 핵심 장면 띠, 눈금, 읽기판.
 * 칸을 누르면 그 구간부터 재생하고, 마우스·포커스를 올리면 읽기판이 그 구간을 미리 읽는다
 */
export function SegmentTimeline() {
  const watch = useWatch()
  const { timeline, keyScenes, queueScene, currentSec, durationSec, active, peekIndex } = watch
  const firstStartSec = timeline.sections[0]?.startSec ?? 0
  const lastIndex = timeline.sections.length - 1
  const readout = toReadout(watch)
  return (
    <div className="mt-6 [grid-area:time]">
      {/* biome-ignore lint/a11y/useSemanticElements: 폼 입력이 아니라 재생 단추 묶음이라 fieldset 대신 group 역할로 이름만 붙인다 */}
      <div
        role="group"
        aria-label="구간 칸: 누르면 그 구간부터 재생"
        data-peeking={peekIndex === null ? undefined : ''}
        onPointerLeave={watch.endPeek}
        className="group/track relative flex h-[34px] gap-0.5 max-sm:h-7"
      >
        {firstStartSec > 0 && (
          <span
            aria-hidden="true"
            style={{ flexGrow: firstStartSec }}
            className="min-w-1 shrink basis-0 shadow-[inset_0_-2px_0_#4a4c52]"
          />
        )}
        {timeline.sections.map((section, index) => {
          const lengthSec = section.endSec - section.startSec
          const isWide = lengthSec / timeline.endSec > WIDE_SEGMENT_RATIO
          return (
            <button
              type="button"
              // biome-ignore lint/suspicious/noArrayIndexKey: 구간은 시각순 고정 목록이고 같은 시각 구간이 겹칠 수 있다
              key={index}
              aria-label={`${formatTimestamp(section.startSec)}부터 재생. ${section.content}`}
              aria-current={active.index === index ? 'time' : undefined}
              data-peek={peekIndex === index ? '' : undefined}
              data-provisional={timeline.isProvisional && index === lastIndex ? '' : undefined}
              style={{ flexGrow: Math.max(lengthSec, 1) }}
              onClick={() => watch.seekTo(section.startSec, true)}
              onPointerEnter={() => watch.showPeek(index)}
              onFocus={() => watch.showPeek(index)}
              onBlur={watch.endPeek}
              className={`group/seg relative min-w-1 shrink basis-0 cursor-pointer border-0 p-0 transition-[background-color,transform,opacity] duration-100 aria-[current=time]:bg-accent data-peek:-translate-y-1.5 data-peek:bg-on-stage data-peek:shadow-[0_6px_0_var(--color-on-stage)] data-provisional:bg-transparent data-provisional:outline-2 data-provisional:outline-[#6a6c72] data-provisional:outline-dashed data-provisional:-outline-offset-2 group-data-peeking/track:not-data-peek:opacity-45 ${index % 2 === 0 ? 'bg-[#55575c]' : 'bg-[#484a4f]'}`}
            >
              {isWide && (
                <span className="pointer-events-none absolute top-2 left-[5px] font-extrabold font-num text-[13px] text-on-stage leading-none group-aria-[current=time]/seg:text-on-accent group-data-peek/seg:text-stage max-sm:hidden">
                  {formatTimestamp(section.startSec)}
                </span>
              )}
            </button>
          )
        })}
        <i
          aria-hidden="true"
          style={{ left: `${Math.min(PERCENT, (currentSec / timeline.endSec) * PERCENT)}%` }}
          className="pointer-events-none absolute -top-1.5 -bottom-1.5 -ml-px w-0.5 bg-on-stage transition-[left] duration-250 ease-linear"
        />
      </div>
      <div aria-hidden="true" className="relative mt-1 h-1.5">
        {keyScenes.map((scene) => (
          <i
            key={scene.startSec}
            data-on={queueScene?.startSec === scene.startSec ? '' : undefined}
            style={{
              left: `${(scene.startSec / timeline.endSec) * PERCENT}%`,
              width: `${((scene.endSec - scene.startSec) / timeline.endSec) * PERCENT}%`,
            }}
            className="absolute inset-y-0 bg-[#6a6c72] data-on:bg-accent"
          />
        ))}
      </div>
      <div
        aria-hidden="true"
        className="mt-1 flex justify-between font-bold font-num text-[13px] text-on-stage-mute"
      >
        <span>0:00</span>
        <span>{durationSec === null ? '길이 확인 중' : formatTimestamp(durationSec)}</span>
      </div>
      <div
        data-peek={readout.isPeek ? '' : undefined}
        className="group/readout mt-4 grid min-h-[104px] grid-cols-[168px_minmax(0,1fr)] items-start gap-6 border-on-stage border-t-2 py-4 data-peek:border-dashed max-lg:grid-cols-[120px_minmax(0,1fr)] max-sm:min-h-0 max-sm:grid-cols-1 max-sm:gap-1"
      >
        <p className="col-span-full m-0 font-black text-[13px] text-accent group-data-peek/readout:text-on-stage">
          {readout.label}
        </p>
        <p className="m-0 font-extrabold font-num text-[60px] tabular-nums leading-[0.9] tracking-[-0.03em] group-data-peek/readout:text-on-stage-mute max-lg:text-[44px] max-sm:text-[34px]">
          {formatTimestamp(readout.timeSec)}
        </p>
        <p className="m-0 font-extrabold text-[19px] leading-normal tracking-[-0.02em] max-sm:text-[16px]">
          {readout.text}
        </p>
      </div>
    </div>
  )
}

/**
 * 읽기판: 칸을 가리키면 그 구간 미리 읽기, 아니면 지금 구간(이어보기 중이면 장면 순번, 공유 시점으로 연 뒤 재생 전이면
 * 그 표시, 첫 구간 앞이면 도입)
 */
function toReadout(watch: WatchState): Readout {
  const { timeline, currentSec, active, peekIndex } = watch
  const peeked = peekIndex === null ? undefined : timeline.sections[peekIndex]
  if (peeked !== undefined) {
    const range = `${formatTimestamp(peeked.startSec)}–${formatTimestamp(peeked.endSec)}`
    return {
      label: `미리 읽기 · ${range} · ${formatSectionLength(peeked.endSec - peeked.startSec)}`,
      timeSec: peeked.startSec,
      text: peeked.content,
      isPeek: true,
    }
  }
  const current = active.index === null ? undefined : timeline.sections[active.index]
  const firstStartSec = timeline.sections[0]?.startSec ?? 0
  return {
    label: toNowLabel(watch),
    timeSec: currentSec,
    text: current?.content ?? `첫 구간은 ${formatTimestamp(firstStartSec)}에 시작합니다.`,
    isPeek: false,
  }
}

function toNowLabel(watch: WatchState): string {
  const { timeline, keyScenes, queue, currentSec, active, isPlaying, startSec } = watch
  if (queue.status === 'playing') return `핵심 장면 ${queue.index + 1} / ${keyScenes.length}`
  const isAtSharedStart =
    !isPlaying &&
    startSec !== undefined &&
    startSec > 0 &&
    Math.abs(currentSec - startSec) < SHARED_START_TOLERANCE_SEC
  if (isAtSharedStart) return '공유된 시점부터'
  if (active.index === null) return '도입'
  return `지금 구간 ${active.index + 1} / ${timeline.sections.length}`
}
