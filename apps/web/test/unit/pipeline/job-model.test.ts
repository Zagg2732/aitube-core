import type { AdminJob } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import { formatJobFailure } from '../../../src/features/pipeline/model/job-display'
import { parseJobFilter, toJobFilterHref } from '../../../src/features/pipeline/model/job-filter'
import { readRetryJobForm, readSubmitJobForm } from '../../../src/features/pipeline/model/job-forms'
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

describe('제출·재시도 폼 읽기', () => {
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
