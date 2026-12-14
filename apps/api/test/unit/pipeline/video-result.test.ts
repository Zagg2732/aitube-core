// 관리자 영상 결과 상세의 세대 선택(domain/video-result.ts)과 리비전 행 → 응답 매핑(repository/video-result.mapper.ts).
// 대표 잡 선택·세대 목록 조회는 test/db/pipeline-video-result.db.test.ts, 404·400 배선은 test/http/pipeline.http.test.ts.
import type { NormalizedSummary } from '@aitube/job-contracts'
import { describe, expect, it } from 'vitest'
import { chooseRevisionGeneration } from '../../../src/modules/pipeline/domain/video-result.js'
import {
  toSummaryRevisionView,
  toTranscriptRevisionView,
} from '../../../src/modules/pipeline/repository/video-result.mapper.js'

const createdAt = new Date('2026-12-10T00:00:00.000Z')

describe('보여 줄 세대(chooseRevisionGeneration)', () => {
  it('요청이 없으면 최신 세대, 리비전이 없으면 none이다', () => {
    expect(chooseRevisionGeneration([1, 2, 4], undefined)).toEqual({
      outcome: 'selected',
      generation: 4,
    })
    expect(chooseRevisionGeneration([], undefined)).toEqual({ outcome: 'none' })
  })

  it('요청한 세대에 리비전이 있으면 그 세대이고, 없으면(리비전이 하나도 없어도) missing이다', () => {
    expect(chooseRevisionGeneration([1, 2, 4], 2)).toEqual({ outcome: 'selected', generation: 2 })
    // 3세대는 리비전 없이 지나간 세대(실패 뒤 재시도)다
    expect(chooseRevisionGeneration([1, 2, 4], 3)).toEqual({ outcome: 'missing' })
    expect(chooseRevisionGeneration([], 1)).toEqual({ outcome: 'missing' })
  })
})

describe('리비전 행 매핑', () => {
  it('전사는 세그먼트 시각을 ms에서 초로 되돌리고 반복 구간을 그대로 싣는다', () => {
    const repetition = { startSec: 1.5, endSec: 9.25, firstSegmentIndex: 1, repeats: 6 }
    const view = toTranscriptRevisionView({
      jobKey: 'transcribe-Synth_vid-1-large-v3',
      generation: 1,
      whisperModel: 'large-v3',
      language: 'ko',
      transcript: {
        source: 'whisper',
        model: 'large-v3',
        language: 'ko',
        segments: [
          { startMs: 0, endMs: 1500, text: '합성 첫 문장' },
          { startMs: 1500, endMs: 1761, text: '합성 반복' },
        ],
      },
      repetition,
      createdAt,
    })
    expect(view).toEqual({
      jobKey: 'transcribe-Synth_vid-1-large-v3',
      generation: 1,
      whisperModel: 'large-v3',
      language: 'ko',
      createdAt: '2026-12-10T00:00:00.000Z',
      segments: [
        { startSec: 0, endSec: 1.5, text: '합성 첫 문장' },
        { startSec: 1.5, endSec: 1.761, text: '합성 반복' },
      ],
      repetition,
    })
  })

  it('요약은 본문 필드를 계약 형태(장면 시각 startSec)로 옮기고 워커 메타(model·attempts·createdAtMs)는 싣지 않는다', () => {
    const summary: NormalizedSummary = {
      model: 'gemma4:12b',
      createdAtMs: Date.parse('2026-12-09T23:59:00.000Z'),
      attempts: 2,
      oneLine: '합성 한 줄 요약',
      keyPoints: ['합성 핵심 1'],
      details: [{ start: 30, content: '합성 상세' }],
      terms: [{ term: '합성 용어', description: '합성 설명' }],
      watchPoints: [
        {
          audience: '합성 시청자',
          reason: '합성 이유',
          scenes: [{ start: 95, description: '합성 장면' }],
        },
      ],
      aiTech: ['합성 AI 기술'],
      generalTech: ['합성 일반 기술'],
    }
    const view = toSummaryRevisionView({
      jobKey: 'summarize-Synth_vid-1-large-v3--gemma4%3A12b',
      generation: 3,
      summaryModel: 'gemma4:12b',
      summary,
      createdAt,
    })
    expect(view).toEqual({
      jobKey: 'summarize-Synth_vid-1-large-v3--gemma4%3A12b',
      generation: 3,
      summaryModel: 'gemma4:12b',
      createdAt: '2026-12-10T00:00:00.000Z',
      oneLine: '합성 한 줄 요약',
      keyPoints: ['합성 핵심 1'],
      details: [{ startSec: 30, content: '합성 상세' }],
      terms: [{ term: '합성 용어', description: '합성 설명' }],
      watchPoints: [
        {
          audience: '합성 시청자',
          reason: '합성 이유',
          scenes: [{ startSec: 95, description: '합성 장면' }],
        },
      ],
      aiTech: ['합성 AI 기술'],
      generalTech: ['합성 일반 기술'],
    })
  })
})
