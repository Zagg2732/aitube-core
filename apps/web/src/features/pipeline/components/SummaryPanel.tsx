import type { AdminSummaryResult, AdminTranscriptResult } from '@aitube/contracts'
import type { ReactNode } from 'react'
import { FilterTabs } from '@/components/FilterTabs'
import { formatDateTime } from '@/lib/format-date-time'
import {
  formatSummaryMissingReason,
  formatTimestamp,
  isSummaryFromOlderTranscript,
  toYoutubeWatchHref,
} from '../model/video-result-display'
import { type GenerationSelection, toGenerationTabs } from '../model/video-result-query'

interface SummaryPanelProps {
  videoId: string
  summary: AdminSummaryResult | null
  /** 요약이 없을 때의 이유와 "이전 전사 세대 기준" 판정에 쓰는 표시 중인 전사 */
  transcript: AdminTranscriptResult | null
  selection: GenerationSelection
}

interface SummaryBodyProps {
  videoId: string
  summary: AdminSummaryResult
}

interface SummarySectionProps {
  heading: string
  children: ReactNode
}

interface TimestampLinkProps {
  videoId: string
  startSec: number
}

/** 요약 영역: 세대 선택(2세대 이상), 세대·모델·저장 시각, 본문. 요약이 없으면 응답으로 알 수 있는 이유 */
export function SummaryPanel({ videoId, summary, transcript, selection }: SummaryPanelProps) {
  if (summary === null) {
    return (
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">요약</h2>
        <p role="status" className="text-sm text-zinc-500">
          요약 없음 · {formatSummaryMissingReason(transcript)}
        </p>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">요약</h2>
      {summary.generations.length > 1 && (
        <FilterTabs
          label="요약 세대"
          tabs={toGenerationTabs(
            selection,
            'summaryGeneration',
            summary.generations,
            summary.generation,
          )}
        />
      )}
      <p className="text-sm text-zinc-500">
        {summary.generation}차 · {summary.summaryModel} · {formatDateTime(summary.createdAt)}
      </p>
      {transcript && isSummaryFromOlderTranscript(summary, transcript) && (
        <p role="note" className="text-sm text-amber-700 dark:text-amber-400">
          이전 전사 세대 기준 요약입니다. 아래 전사보다 먼저 만들어졌습니다.
        </p>
      )}
      <SummaryBody videoId={videoId} summary={summary} />
    </section>
  )
}

/** 요약 본문. 비어 있는 항목은 제목째 뺀다 */
function SummaryBody({ videoId, summary }: SummaryBodyProps) {
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-base font-medium">{summary.oneLine}</p>
      {summary.keyPoints.length > 0 && (
        <SummarySection heading="핵심 내용">
          <ul className="list-disc pl-5">
            {summary.keyPoints.map((point, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 순서가 바뀌지 않는 정적 목록이고 같은 문장이 되풀이될 수 있다
              <li key={index}>{point}</li>
            ))}
          </ul>
        </SummarySection>
      )}
      {summary.details.length > 0 && (
        <SummarySection heading="상세">
          <ul className="flex flex-col gap-1">
            {summary.details.map((detail, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 순서가 바뀌지 않는 정적 목록이고 같은 문장이 되풀이될 수 있다
              <li key={index}>
                <TimestampLink videoId={videoId} startSec={detail.startSec} /> {detail.content}
              </li>
            ))}
          </ul>
        </SummarySection>
      )}
      {summary.terms.length > 0 && (
        <SummarySection heading="용어">
          <dl className="flex flex-col gap-1">
            {summary.terms.map((term, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 순서가 바뀌지 않는 정적 목록이고 같은 문장이 되풀이될 수 있다
              <div key={index}>
                <dt className="inline font-medium">{term.term}</dt>
                <dd className="inline"> — {term.description}</dd>
              </div>
            ))}
          </dl>
        </SummarySection>
      )}
      {summary.watchPoints.length > 0 && (
        <SummarySection heading="볼 포인트">
          <ul className="flex flex-col gap-2">
            {summary.watchPoints.map((point, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 순서가 바뀌지 않는 정적 목록이고 같은 문장이 되풀이될 수 있다
              <li key={index}>
                <p>
                  <span className="font-medium">{point.audience}</span> · {point.reason}
                </p>
                <ul className="pl-5">
                  {point.scenes.map((scene, sceneIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: 순서가 바뀌지 않는 정적 목록이고 같은 문장이 되풀이될 수 있다
                    <li key={sceneIndex}>
                      <TimestampLink videoId={videoId} startSec={scene.startSec} />{' '}
                      {scene.description}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </SummarySection>
      )}
      {summary.aiTech.length > 0 && (
        <SummarySection heading="AI 기술">
          <p>{summary.aiTech.join(', ')}</p>
        </SummarySection>
      )}
      {summary.generalTech.length > 0 && (
        <SummarySection heading="일반 기술">
          <p>{summary.generalTech.join(', ')}</p>
        </SummarySection>
      )}
    </div>
  )
}

function SummarySection({ heading, children }: SummarySectionProps) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="font-medium text-zinc-500">{heading}</h3>
      {children}
    </div>
  )
}

/** 장면 시각 링크: YouTube 해당 시점을 새 탭으로 연다 */
function TimestampLink({ videoId, startSec }: TimestampLinkProps) {
  return (
    <a
      href={toYoutubeWatchHref(videoId, startSec)}
      target="_blank"
      rel="noopener noreferrer"
      className="font-mono underline"
    >
      [{formatTimestamp(startSec)}]
    </a>
  )
}
