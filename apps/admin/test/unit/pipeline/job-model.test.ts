import type { AdminJob, AdminJobState } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  canRerunTranscribe,
  formatJobFailure,
  formatJobState,
} from '../../../src/features/pipeline/model/job-display'
import {
  readRerunJobForm,
  readRetryJobForm,
  readSubmitJobForm,
} from '../../../src/features/pipeline/model/job-forms'
import {
  buildJobPageNav,
  DEFAULT_JOB_LIST_QUERY,
  parseJobListQuery,
  toJobListSearch,
} from '../../../src/features/pipeline/model/job-list-query'
import { findJobsNavCurrent } from '../../../src/features/pipeline/model/jobs-nav'

const VIDEO_ID = 'Ab3_dE-fGhI'

describe('잡 목록 쿼리(job-list-query)', () => {
  it('올바른 값은 그대로 쓰고, 없거나 잘못된 값(배열 포함)은 항목별 기본값(전체·최종 처리 시각·50편·1쪽)이다', () => {
    expect(parseJobListQuery({ status: 'failed', sort: 'likes', size: '10', page: '3' })).toEqual({
      status: 'failed',
      sort: 'likes',
      size: 10,
      page: 3,
    })
    expect(parseJobListQuery({})).toEqual(DEFAULT_JOB_LIST_QUERY)
    const invalid = [
      { status: 'done', sort: 'title', size: '20', page: '0' },
      { status: ['failed', 'active'], sort: ['views'], size: ['10'], page: ['2'] },
      { size: 'abc', page: '1.5' },
      { size: '050', page: '-1' },
      { page: '10001' },
      { page: '02' },
    ]
    for (const params of invalid) {
      expect(parseJobListQuery(params), JSON.stringify(params)).toEqual(DEFAULT_JOB_LIST_QUERY)
    }
  })

  it('쿼리 문자열은 네 값을 모두 싣는다(화면 링크와 API 경로가 같다)', () => {
    expect(toJobListSearch({ status: 'active', sort: 'uploaded', size: 30, page: 2 })).toBe(
      '?status=active&sort=uploaded&size=30&page=2',
    )
  })

  it.each([
    ['처음 쪽', 1, { first: null, previous: null, pages: [1, 2, 3], next: 2, last: 10 }],
    ['가운데 쪽', 5, { first: 1, previous: 4, pages: [3, 4, 5, 6, 7], next: 6, last: 10 }],
    ['마지막 쪽', 10, { first: 1, previous: 9, pages: [8, 9, 10], next: null, last: null }],
    ['마지막을 넘는 쪽', 12, { first: 1, previous: 10, pages: [8, 9, 10], next: null, last: null }],
  ] as const)('쪽 이동(%s): 95편·10편씩', (_label, page, expected) => {
    expect(buildJobPageNav(page, 95, 10)).toEqual(expected)
  })

  it('한 쪽에 다 들어가는 1쪽은 쪽 이동이 없다', () => {
    expect(buildJobPageNav(1, 50, 50)).toBeNull()
    expect(buildJobPageNav(1, 0, 50)).toBeNull()
  })
})

describe('사이드바 "영상 처리" 항목(findJobsNavCurrent)', () => {
  it.each([
    ['/admin/jobs', 'page'],
    ['/admin/jobsx', undefined],
    ['/admin/discovery', undefined],
  ])('경로 %s의 aria-current는 %s다', (pathname, expected) => {
    expect(findJobsNavCurrent(pathname)).toBe(expected)
  })
})

describe('실패 표시(formatJobFailure)', () => {
  it.each<[string, Partial<AdminJob>, string]>([
    [
      'kind와 단계',
      { failureKind: 'video-unavailable', failureStage: 'fetch-video-info' },
      'video-unavailable · fetch-video-info',
    ],
    [
      '단계 없는 kind',
      { failureKind: 'attempts-exhausted', failureStage: null },
      'attempts-exhausted',
    ],
    ['실패 아님', { failureKind: null, failureStage: null }, ''],
  ])('%s는 "%s"로 보인다', (_label, fields, expected) => {
    expect(formatJobFailure(createJob(fields))).toBe(expected)
  })
})

describe('상태·세대 표시(formatJobState)', () => {
  it.each<[number, string]>([
    [1, '완료 · 시도 1회'],
    [2, '완료 · 2차 · 시도 1회'],
  ])('%i세대는 "%s"로 보인다', (generation, expected) => {
    expect(formatJobState(createJob({ state: 'COMPLETED', generation, attempt: 1 }))).toBe(expected)
  })
})

describe('재전사 버튼 표시(canRerunTranscribe)', () => {
  it.each<[AdminJobState, AdminJobState | null, boolean]>([
    ['COMPLETED', null, true],
    ['FAILED', null, true],
    // 취소된 전사는 서버가 실패와 같게 재전사를 허용한다
    ['CANCELLED', null, true],
    ['COMPLETED', 'COMPLETED', true],
    ['COMPLETED', 'FAILED', true],
    ['QUEUED', null, false],
    ['RUNNING', null, false],
    ['COMPLETED', 'QUEUED', false],
    ['COMPLETED', 'RUNNING', false],
  ])('전사 %s·요약 %s이면 %s', (transcribe, summarize, expected) => {
    const item = {
      videoId: VIDEO_ID,
      title: null,
      channelTitle: null,
      thumbnailUrl: null,
      transcribe: createJob({ state: transcribe }),
      summarize: summarize === null ? null : createJob({ state: summarize }),
      transcriptRepetition: null,
      updatedAt: '2026-12-11T00:00:00.000Z',
    }
    expect(canRerunTranscribe(item)).toBe(expected)
  })
})

describe('제출·재시도·재전사 폼 읽기', () => {
  it('제출 폼은 링크에서 뽑은 영상 ID를 돌려주고, 못 뽑으면 안내를 돌려준다', () => {
    expect(readSubmitJobForm(createForm({ video: `https://youtu.be/${VIDEO_ID}` }))).toEqual({
      ok: true,
      videoId: VIDEO_ID,
    })
    expect(readSubmitJobForm(createForm({ video: 'https://youtu.be/abc' }))).toEqual({
      ok: false,
      message: '영상 링크(watch·shorts·youtu.be) 또는 11자 영상 ID를 입력하세요.',
    })
  })

  it('재시도 폼은 jobKey를 그대로 돌려주고, 비어 있으면 안내를 돌려준다', () => {
    expect(readRetryJobForm(createForm({ jobKey: 'transcribe-x' }))).toEqual({
      ok: true,
      jobKey: 'transcribe-x',
    })
    expect(readRetryJobForm(createForm({}))).toMatchObject({ ok: false })
  })

  it('재전사 폼은 jobKey를 그대로 돌려주고, 비어 있으면 안내를 돌려준다', () => {
    expect(readRerunJobForm(createForm({ jobKey: 'transcribe-x' }))).toEqual({
      ok: true,
      jobKey: 'transcribe-x',
    })
    expect(readRerunJobForm(createForm({ jobKey: '' }))).toEqual({
      ok: false,
      message: '재전사할 항목을 알 수 없습니다.',
    })
  })
})

function createJob(fields: Partial<AdminJob>): AdminJob {
  return {
    jobKey: 'transcribe-synthetic',
    state: 'FAILED',
    generation: 1,
    attempt: 1,
    failureKind: null,
    failureStage: null,
    ...fields,
  }
}

function createForm(fields: Record<string, string>): FormData {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return formData
}
