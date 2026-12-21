import type { AdminTranscriptResult } from '@aitube/contracts'
import { FilterTabs } from '@/components/FilterTabs'
import { formatDateTime } from '@/lib/format-date-time'
import {
  formatRepetitionBadge,
  formatTimestamp,
  isRepetitionSegment,
  REPETITION_ANCHOR_ID,
} from '../model/video-result-display'
import { type GenerationSelection, toGenerationTabs } from '../model/video-result-query'

interface TranscriptPanelProps {
  transcript: AdminTranscriptResult | null
  selection: GenerationSelection
}

/**
 * 전사 영역: 세대 선택(2세대 이상), 세대·모델·언어·저장 시각, 반복 배지와 이동 링크, 구간 목록 `[m:ss] 텍스트`.
 * 반복 범위의 구간은 mark로 강조하고, 반복이 시작한 구간에 이동 링크의 앵커 id를 둔다
 */
export function TranscriptPanel({ transcript, selection }: TranscriptPanelProps) {
  if (transcript === null) {
    return (
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">전사</h2>
        <p role="status" className="text-sm text-zinc-500">
          전사가 아직 없습니다. 목록에서 전사 상태를 확인하세요.
        </p>
      </section>
    )
  }

  const { repetition } = transcript
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">전사</h2>
      {transcript.generations.length > 1 && (
        <FilterTabs
          label="전사 세대"
          tabs={toGenerationTabs(
            selection,
            'transcriptGeneration',
            transcript.generations,
            transcript.generation,
          )}
        />
      )}
      <p className="text-sm text-zinc-500">
        {transcript.generation}차 · {transcript.whisperModel} · {transcript.language} ·{' '}
        {formatDateTime(transcript.createdAt)}
      </p>
      {repetition && (
        <p className="flex flex-wrap gap-3 text-sm">
          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-900 dark:text-amber-100">
            {formatRepetitionBadge(repetition)}
          </span>
          <a href={`#${REPETITION_ANCHOR_ID}`} className="underline">
            반복 구간으로 이동
          </a>
        </p>
      )}
      <ol className="flex flex-col gap-1 text-sm">
        {transcript.segments.map((segment, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: 순서가 바뀌지 않는 정적 목록이고 같은 문장이 되풀이될 수 있다
            key={index}
            id={repetition?.firstSegmentIndex === index ? REPETITION_ANCHOR_ID : undefined}
          >
            <span className="font-mono text-zinc-500">[{formatTimestamp(segment.startSec)}]</span>{' '}
            {repetition && isRepetitionSegment(index, segment, repetition) ? (
              <mark className="bg-amber-100 dark:bg-amber-900 dark:text-amber-100">
                {segment.text}
              </mark>
            ) : (
              segment.text
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
