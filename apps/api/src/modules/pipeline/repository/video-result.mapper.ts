// 전사·요약 리비전 행 → 관리자 영상 결과 상세 응답 조각(세대 목록은 Service가 붙인다).
// 웹 계약(@aitube/contracts)이 @aitube/job-contracts에 의존하지 않도록 정규화 결과를 계약 형태로 옮겨 싣는다.
import type { AdminSummaryResult, AdminTranscriptResult } from '@aitube/contracts'
import { msToSeconds } from '@aitube/job-contracts'
import type { summaryRevisions, transcriptRevisions } from '../schema/pipeline.schema.js'

type TranscriptRevisionRow = Pick<
  typeof transcriptRevisions.$inferSelect,
  'jobKey' | 'generation' | 'whisperModel' | 'language' | 'transcript' | 'repetition' | 'createdAt'
>

type SummaryRevisionRow = Pick<
  typeof summaryRevisions.$inferSelect,
  'jobKey' | 'generation' | 'summaryModel' | 'summary' | 'createdAt'
>

/** 세대 목록을 뺀 전사 결과 */
export type TranscriptRevisionView = Omit<AdminTranscriptResult, 'generations'>

/** 세대 목록을 뺀 요약 결과 */
export type SummaryRevisionView = Omit<AdminSummaryResult, 'generations'>

/** 전사 리비전: 세그먼트 시각을 정수 ms에서 초로 되돌린다(요약 잡 실행 입력과 같은 변환) */
export function toTranscriptRevisionView(row: TranscriptRevisionRow): TranscriptRevisionView {
  return {
    jobKey: row.jobKey,
    generation: row.generation,
    whisperModel: row.whisperModel,
    language: row.language,
    createdAt: row.createdAt.toISOString(),
    segments: row.transcript.segments.map((segment) => ({
      startSec: msToSeconds(segment.startMs),
      endSec: msToSeconds(segment.endMs),
      text: segment.text,
    })),
    repetition: row.repetition,
  }
}

/** 요약 리비전: 본문 필드를 계약 형태로 옮긴다(장면 시각 start → startSec). 워커가 보낸 model·attempts·createdAtMs는 싣지 않는다 */
export function toSummaryRevisionView(row: SummaryRevisionRow): SummaryRevisionView {
  const { summary } = row
  return {
    jobKey: row.jobKey,
    generation: row.generation,
    summaryModel: row.summaryModel,
    createdAt: row.createdAt.toISOString(),
    oneLine: summary.oneLine,
    keyPoints: summary.keyPoints,
    details: summary.details.map((detail) => ({ startSec: detail.start, content: detail.content })),
    terms: summary.terms.map((term) => ({ term: term.term, description: term.description })),
    watchPoints: summary.watchPoints.map((point) => ({
      audience: point.audience,
      reason: point.reason,
      scenes: point.scenes.map((scene) => ({
        startSec: scene.start,
        description: scene.description,
      })),
    })),
    aiTech: summary.aiTech,
    generalTech: summary.generalTech,
  }
}
