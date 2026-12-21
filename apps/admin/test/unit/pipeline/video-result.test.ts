import type {
  AdminSummaryResult,
  AdminTranscriptResult,
  AdminVideoResultResponse,
} from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { VideoResult } from '../../../src/features/pipeline/components/VideoResult'
import type { GenerationSelection } from '../../../src/features/pipeline/model/video-result-query'

const VIDEO_ID = 'Ab3_dE-fGhI'
const MARK_PATTERN = /<mark[^>]*>([^<]*)<\/mark>/g

describe('영상 결과 상세(VideoResult)', () => {
  it('제목(없으면 영상 ID)과 YouTube 원본 링크(새 탭)를 보인다', () => {
    const html = renderResult({ title: '합성 영상' })
    expect(html).toContain('합성 영상')
    expect(html).toContain(`href="https://www.youtube.com/watch?v=${VIDEO_ID}"`)
    expect(html).toContain('target="_blank"')
    expect(renderResult({ title: null })).toContain(VIDEO_ID)
  })

  it('반복 세대는 배지·이동 링크를 보이고 반복 구간만 강조하며 시작 구간에 앵커를 둔다', () => {
    const html = renderResult({
      transcript: createTranscript({
        segments: [
          { startSec: 0, endSec: 4, text: '정상 구간' },
          { startSec: 4, endSec: 8, text: '반복 하나' },
          { startSec: 8, endSec: 12, text: '반복 둘' },
          { startSec: 12, endSec: 16, text: '반복 뒤' },
        ],
        repetition: { startSec: 4, endSec: 12, firstSegmentIndex: 1, repeats: 2 },
      }),
    })
    expect(html).toContain('반복 감지 · 요약 건너뜀 (0:04~0:12, 2회)')
    expect(html).toContain('href="#repetition-start"')
    expect(html).toContain('id="repetition-start"')
    expect([...html.matchAll(MARK_PATTERN)].map((match) => match[1])).toEqual([
      '반복 하나',
      '반복 둘',
    ])
    expect(html).toContain('이 전사 세대에서 반복이 감지되어 요약을 건너뛰었습니다.')
  })

  it('반복이 없으면 배지·강조가 없고 구간을 [m:ss] 텍스트로 보인다', () => {
    const html = renderResult({
      transcript: createTranscript({ segments: [{ startSec: 65, endSec: 70, text: '정상 구간' }] }),
    })
    expect(html).toContain('[1:05]')
    expect(html).not.toContain('반복 감지')
    expect(html).not.toContain('<mark')
  })

  it('세대 선택은 세대가 2개 이상인 쪽에만 있다', () => {
    const html = renderResult({
      transcript: createTranscript({ generation: 2, generations: [1, 2] }),
      summary: createSummary({}),
    })
    expect(html).toContain('aria-label="전사 세대"')
    expect(html).not.toContain('aria-label="요약 세대"')
  })

  it('장면 시각은 YouTube 해당 시점 링크(새 탭)다', () => {
    const html = renderResult({
      transcript: createTranscript({}),
      summary: createSummary({
        details: [{ startSec: 30, content: '합성 설명' }],
        watchPoints: [
          {
            audience: '합성 시청자',
            reason: '합성 이유',
            scenes: [{ startSec: 3725, description: '합성 장면' }],
          },
        ],
      }),
    })
    expect(html).toContain(`href="https://www.youtube.com/watch?v=${VIDEO_ID}&amp;t=30s"`)
    expect(html).toContain(`href="https://www.youtube.com/watch?v=${VIDEO_ID}&amp;t=3725s"`)
    expect(html).toContain('[1:02:05]')
  })

  it('요약이 표시 중인 전사보다 먼저 저장됐으면 이전 전사 세대 기준이라고 안내한다', () => {
    const transcript = createTranscript({ createdAt: '2026-12-12T00:00:00.000Z' })
    const older = renderResult({
      transcript,
      summary: createSummary({ createdAt: '2026-12-11T00:00:00.000Z' }),
    })
    const newer = renderResult({
      transcript,
      summary: createSummary({ createdAt: '2026-12-13T00:00:00.000Z' }),
    })
    expect(older).toContain('이전 전사 세대 기준 요약입니다.')
    expect(newer).not.toContain('이전 전사 세대 기준 요약입니다.')
  })

  it('전사·요약이 없으면 각각 없음 안내를 보인다', () => {
    const html = renderResult({})
    expect(html).toContain('요약 없음 · 전사가 아직 없어 요약도 없습니다.')
    expect(html).toContain('전사가 아직 없습니다.')
  })

  it('조회 실패는 결과 대신 오류 안내(alert)로 보인다', () => {
    const html = renderToStaticMarkup(
      createElement(VideoResult, {
        result: { ok: false, failure: 'unreachable', message: '합성 안내' },
        selection: {},
      }),
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('합성 안내')
    expect(html).not.toContain('전사')
  })
})

function renderResult(
  fields: Partial<AdminVideoResultResponse>,
  selection: GenerationSelection = {},
): string {
  const body: AdminVideoResultResponse = {
    videoId: VIDEO_ID,
    title: null,
    transcript: null,
    summary: null,
    ...fields,
  }
  return renderToStaticMarkup(createElement(VideoResult, { result: { ok: true, body }, selection }))
}

function createTranscript(fields: Partial<AdminTranscriptResult>): AdminTranscriptResult {
  return {
    jobKey: 'transcribe-synthetic',
    generation: 1,
    generations: [1],
    whisperModel: 'large-v3',
    language: 'ko',
    createdAt: '2026-12-11T00:00:00.000Z',
    segments: [],
    repetition: null,
    ...fields,
  }
}

function createSummary(fields: Partial<AdminSummaryResult>): AdminSummaryResult {
  return {
    jobKey: 'summarize-synthetic',
    generation: 1,
    generations: [1],
    summaryModel: 'synthetic-model',
    createdAt: '2026-12-11T00:00:00.000Z',
    oneLine: '합성 한 줄 요약',
    keyPoints: [],
    details: [],
    terms: [],
    watchPoints: [],
    aiTech: [],
    generalTech: [],
    ...fields,
  }
}
