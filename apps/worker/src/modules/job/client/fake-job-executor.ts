// 가짜 실행기(WORKER_EXECUTOR=fake): 실제 yt2script 없이 계약 결과 스키마를 통과하는 합성 결과를 만든다.
// 감독·complete 흐름을 실제 자식 프로세스로 확인하는 용도다. 실제 전사·요약 실행기는 Ticket 17·18이다.
import type { SummaryResult, TranscriptResult } from '@aitube/job-contracts'
import type { JobChildRequest } from './job-process.client.js'

const FAKE_LANGUAGE = 'ko'

/** 잡 종류별 합성 결과(전사: transcriptResultSchema, 요약: summaryResultSchema 형태) */
export function createFakeJobResult(request: JobChildRequest): TranscriptResult | SummaryResult {
  if (request.kind === 'transcribe') {
    return {
      source: 'whisper',
      model: request.params.whisperModel,
      language: FAKE_LANGUAGE,
      segments: [{ start: 0, end: 1.5, text: '합성 전사 문장' }],
    }
  }
  return {
    model: request.params.summaryModel,
    createdAt: new Date().toISOString(),
    attempts: 1,
    oneLine: '합성 한 줄 요약',
    keyPoints: ['합성 핵심'],
    details: [{ start: 0, content: '합성 세부 내용' }],
    terms: [],
    watchPoints: [],
    aiTech: [],
    generalTech: [],
  }
}
