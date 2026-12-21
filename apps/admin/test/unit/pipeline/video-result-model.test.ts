import type {
  AdminSummaryResult,
  AdminTranscriptResult,
  TranscriptRepetition,
} from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  formatRepetitionBadge,
  formatSummaryMissingReason,
  formatTimestamp,
  isRepetitionSegment,
  isSummaryFromOlderTranscript,
  toYoutubeWatchHref,
} from '../../../src/features/pipeline/model/video-result-display'
import {
  parseGenerationSelection,
  toGenerationQuery,
  toGenerationTabs,
  toVideoResultHref,
} from '../../../src/features/pipeline/model/video-result-query'

const VIDEO_ID = 'Ab3_dE-fGhI'
const REPETITION: TranscriptRepetition = {
  startSec: 65.4,
  endSec: 160.2,
  firstSegmentIndex: 2,
  repeats: 12,
}

describe('영상 시각 표시(formatTimestamp)', () => {
  it.each([
    [0, '0:00'],
    [5.9, '0:05'],
    [65, '1:05'],
    [3599, '59:59'],
    [3600, '1:00:00'],
    [3725.5, '1:02:05'],
    [36_061, '10:01:01'],
  ])('%f초는 %s다', (seconds, expected) => {
    expect(formatTimestamp(seconds)).toBe(expected)
  })
})

describe('YouTube 링크(toYoutubeWatchHref)', () => {
  it('시각이 없으면 원본 영상 링크다', () => {
    expect(toYoutubeWatchHref(VIDEO_ID)).toBe(`https://www.youtube.com/watch?v=${VIDEO_ID}`)
  })

  it('시각(초, 소수는 버림)을 주면 그 시점에서 시작한다', () => {
    expect(toYoutubeWatchHref(VIDEO_ID, 125.8)).toBe(
      `https://www.youtube.com/watch?v=${VIDEO_ID}&t=125s`,
    )
    expect(toYoutubeWatchHref(VIDEO_ID, 0)).toBe(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=0s`)
  })
})

describe('반복 표시', () => {
  it('배지는 반복 시작~끝 시각과 횟수를 담는다', () => {
    expect(formatRepetitionBadge(REPETITION)).toBe('반복 감지 · 요약 건너뜀 (1:05~2:40, 12회)')
  })

  it.each([
    ['반복 시작 앞 구간', 1, 60, false],
    ['반복이 시작한 구간', 2, 65.4, true],
    ['반복 중간 구간', 3, 100, true],
    ['반복 끝 직전에 시작한 구간', 4, 160, true],
    ['반복이 끝난 시각에 시작한 구간', 5, 160.2, false],
    ['반복 뒤 구간', 6, 200, false],
  ])('%s(index %i, %f초 시작)는 강조 대상 %s다', (_label, index, startSec, expected) => {
    const segment = { startSec, endSec: startSec + 5, text: '합성' }
    expect(isRepetitionSegment(index, segment, REPETITION)).toBe(expected)
  })
})

describe('이전 전사 세대 기준 요약(isSummaryFromOlderTranscript)', () => {
  it.each([
    ['요약이 전사보다 먼저 저장됨', '2026-12-10T00:00:00.000Z', true],
    ['요약이 전사와 같은 시각', '2026-12-11T00:00:00.000Z', false],
    ['요약이 전사보다 나중에 저장됨', '2026-12-12T00:00:00.000Z', false],
  ])('%s이면 %s다', (_label, summaryCreatedAt, expected) => {
    expect(
      isSummaryFromOlderTranscript(
        createSummary({ createdAt: summaryCreatedAt }),
        createTranscript({ createdAt: '2026-12-11T00:00:00.000Z' }),
      ),
    ).toBe(expected)
  })
})

describe('요약 없음 이유(formatSummaryMissingReason)', () => {
  it('전사가 없으면 전사가 아직 없다고 안내한다', () => {
    expect(formatSummaryMissingReason(null)).toBe('전사가 아직 없어 요약도 없습니다.')
  })

  it('표시 중인 전사에 반복이 있으면 요약을 건너뛰었다고 안내한다', () => {
    expect(formatSummaryMissingReason(createTranscript({ repetition: REPETITION }))).toBe(
      '이 전사 세대에서 반복이 감지되어 요약을 건너뛰었습니다.',
    )
  })

  it('정상 전사인데 요약이 없으면 대기·처리 중이거나 실패일 수 있다고 안내한다', () => {
    expect(formatSummaryMissingReason(createTranscript({}))).toContain('대기·처리 중')
  })
})

describe('세대 선택 쿼리(video-result-query)', () => {
  it.each([
    [
      { transcriptGeneration: '2', summaryGeneration: '3' },
      { transcriptGeneration: 2, summaryGeneration: 3 },
    ],
    [{}, { transcriptGeneration: undefined, summaryGeneration: undefined }],
    [
      { transcriptGeneration: '0', summaryGeneration: '01' },
      { transcriptGeneration: undefined, summaryGeneration: undefined },
    ],
    [
      { transcriptGeneration: '-1', summaryGeneration: '1.5' },
      { transcriptGeneration: undefined, summaryGeneration: undefined },
    ],
    [
      { transcriptGeneration: ['1', '2'], summaryGeneration: 'abc' },
      { transcriptGeneration: undefined, summaryGeneration: undefined },
    ],
  ])('쿼리 %o는 %o로 해석한다(잘못된 값은 최신 세대)', (query, expected) => {
    expect(parseGenerationSelection(query)).toEqual(expected)
  })

  it('쿼리 문자열은 고른 쪽만 담고, 둘 다 없으면 빈 문자열이다', () => {
    expect(toGenerationQuery({ transcriptGeneration: 2, summaryGeneration: 3 })).toBe(
      '?transcriptGeneration=2&summaryGeneration=3',
    )
    expect(toGenerationQuery({ summaryGeneration: 3 })).toBe('?summaryGeneration=3')
    expect(toGenerationQuery({})).toBe('')
  })

  it('세대 탭 링크는 그쪽 세대만 바꾸고 다른 쪽 선택을 유지하며, 표시 중인 세대가 현재 탭이다', () => {
    expect(toGenerationTabs({ summaryGeneration: 1 }, 'transcriptGeneration', [1, 2], 2)).toEqual([
      {
        key: '1',
        href: '?transcriptGeneration=1&summaryGeneration=1',
        label: '1차',
        isCurrent: false,
      },
      {
        key: '2',
        href: '?transcriptGeneration=2&summaryGeneration=1',
        label: '2차',
        isCurrent: true,
      },
    ])
    expect(
      toGenerationTabs({ transcriptGeneration: 1 }, 'summaryGeneration', [1, 3], 3).map(
        (tab) => tab.href,
      ),
    ).toEqual([
      '?transcriptGeneration=1&summaryGeneration=1',
      '?transcriptGeneration=1&summaryGeneration=3',
    ])
  })

  it('다른 쪽을 고르지 않았으면 링크에도 넣지 않는다(최신 세대 유지)', () => {
    expect(toGenerationTabs({}, 'summaryGeneration', [1], 1)[0].href).toBe('?summaryGeneration=1')
  })

  it('상세 화면 경로는 영상 ID를 경로 조각으로 인코딩한다', () => {
    expect(toVideoResultHref(VIDEO_ID)).toBe(`/admin/jobs/${VIDEO_ID}`)
    expect(toVideoResultHref('a/b?c')).toBe('/admin/jobs/a%2Fb%3Fc')
  })
})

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
