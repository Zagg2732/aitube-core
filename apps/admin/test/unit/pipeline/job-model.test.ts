import type { AdminJob, AdminJobState } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  canRerunTranscribe,
  formatJobFailure,
  formatJobState,
} from '../../../src/features/pipeline/model/job-display'
import { parseJobFilter, toJobFilterHref } from '../../../src/features/pipeline/model/job-filter'
import {
  readRerunJobForm,
  readRetryJobForm,
  readSubmitJobForm,
} from '../../../src/features/pipeline/model/job-forms'
import { findJobsNavCurrent } from '../../../src/features/pipeline/model/jobs-nav'

const VIDEO_ID = 'Ab3_dE-fGhI'

describe('잡 목록 필터(job-filter)', () => {
  it.each([
    ['active', 'active'],
    ['failed', 'failed'],
    ['all', 'all'],
    [undefined, 'all'],
    ['done', 'all'],
    [['failed', 'active'], 'all'],
  ] as const)('?status=%s는 %s 필터다', (value, expected) => {
    expect(parseJobFilter(value as string | string[] | undefined)).toBe(expected)
  })

  it('필터 탭 링크는 같은 화면의 ?status= 쿼리다', () => {
    expect(toJobFilterHref('failed')).toBe('?status=failed')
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
