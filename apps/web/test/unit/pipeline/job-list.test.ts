import type { AdminJob, AdminVideoJobs } from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JobList } from '../../../src/features/pipeline/components/JobList'
import type { JobFormState } from '../../../src/features/pipeline/model/job-forms'

const VIDEO_ID = 'Ab3_dE-fGhI'
const UPDATED_AT = '2026-12-11T00:00:00.000Z'
/** 결과 폼(id="job-retry"·"job-rerun")의 속성과 안쪽 마크업, 그 폼으로 제출하는 행 버튼 */
const FORM_PATTERN = /<form([^>]*)>(.*?)<\/form>/gs
const RETRY_BUTTON_PATTERN = /<button[^>]*form="job-retry"[^>]*>/g
const RERUN_BUTTON_PATTERN = /<button[^>]*form="job-rerun"[^>]*>/g
/** 문단의 속성과 글자(결과 문구는 태그 없는 글자다) */
const PARAGRAPH_PATTERN = /<p([^>]*)>([^<]*)<\/p>/g

// 서버 액션 실행 뒤의 폼 상태를 정적 렌더에서 주려고 useActionState만 바꾼다(나머지는 실제 React).
// 재시도·재전사 폼이 같은 상태를 받으므로 결과 문구는 폼 id로 골라 본다
const action = vi.hoisted(() => ({ state: undefined as JobFormState }))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useActionState: () => [action.state, () => {}, false],
}))

afterEach(() => {
  action.state = undefined
})

describe('잡 목록(JobList)', () => {
  it('재시도 버튼은 FAILED 잡(전사·요약 각각)에만 있고 jobKey를 담아 목록 수준 재시도 폼으로 제출한다', () => {
    const html = renderList([
      createRow({
        transcribe: createJob('transcribe', { state: 'COMPLETED', attempt: 1 }),
        summarize: createJob('summarize', {
          state: 'FAILED',
          attempt: 3,
          failureKind: 'attempts-exhausted',
        }),
      }),
      createRow({
        videoId: 'Zz9_yX-wVuT',
        transcribe: createJob('transcribe', {
          state: 'FAILED',
          failureKind: 'video-unavailable',
          failureStage: 'fetch-video-info',
        }),
      }),
    ])
    const buttons = html.match(RETRY_BUTTON_PATTERN) ?? []
    expect(buttons).toHaveLength(2)
    expect(buttons.some((button) => button.includes('value="summarize-synthetic"'))).toBe(true)
    expect(buttons.every((button) => button.includes('name="jobKey"'))).toBe(true)
    expect(html).toContain('요약 재시도')
    expect(html).toContain('전사 재시도')
    expect(html).toContain('실패 · 시도 3회')
    expect(html).toContain('attempts-exhausted')
    expect(html).toContain('video-unavailable · fetch-video-info')
  })

  it('진행 중·완료 잡에는 재시도 버튼이 없고, 제목·요약 잡이 없으면 빈칸이다', () => {
    const html = renderList([
      createRow({ title: null, transcribe: createJob('transcribe', { state: 'RUNNING' }) }),
    ])
    expect(html).not.toContain('재시도</button>')
    expect(html).toContain('실행 중 · 시도 1회')
    expect(html).not.toContain('합성 영상')
    // 요약 잡이 없으면 상태·시도 칸이 전사 하나뿐이다
    expect(html.match(/시도 \d+회/g)).toHaveLength(1)
  })

  it('재전사 버튼은 재전사할 수 있는 행에만 맨 오른쪽 칸에 있고 전사 jobKey를 담아 목록 수준 재전사 폼으로 제출한다', () => {
    const html = renderList([
      createRow({ transcribe: createJob('transcribe', { state: 'COMPLETED' }) }),
      createRow({
        videoId: 'Zz9_yX-wVuT',
        transcribe: createJob('transcribe', { jobKey: 'transcribe-running', state: 'RUNNING' }),
      }),
    ])
    const buttons = html.match(RERUN_BUTTON_PATTERN) ?? []
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toContain('name="jobKey"')
    expect(buttons[0]).toContain('value="transcribe-synthetic"')
    expect(html).toContain('재전사</button>')
    expect(html).toContain('재전사</th>')
  })

  it('2세대부터 상태 뒤에 "N차"를 붙이고 1세대는 그대로 보인다', () => {
    const html = renderList([
      createRow({
        transcribe: createJob('transcribe', { state: 'COMPLETED', generation: 2 }),
        summarize: createJob('summarize', { state: 'RUNNING', generation: 1 }),
      }),
    ])
    expect(html).toContain('완료 · 2차 · 시도 1회')
    expect(html).toContain('실행 중 · 시도 1회')
  })

  it.each<[string, string, JobFormState, { status: string; alert: string }]>([
    [
      '재시도 성공',
      'job-retry',
      { ok: true, message: 'summarize-synthetic: 다시 대기열에 넣었습니다.' },
      { status: 'summarize-synthetic: 다시 대기열에 넣었습니다.', alert: '' },
    ],
    [
      '재시도 409',
      'job-retry',
      { ok: false, message: 'summarize-synthetic: 이미 실패 상태가 아니라 재시도하지 않았습니다.' },
      { status: '', alert: 'summarize-synthetic: 이미 실패 상태가 아니라 재시도하지 않았습니다.' },
    ],
    [
      '재전사 성공',
      'job-rerun',
      { ok: true, message: 'transcribe-synthetic: 재전사를 대기열에 넣었습니다(2차).' },
      { status: 'transcribe-synthetic: 재전사를 대기열에 넣었습니다(2차).', alert: '' },
    ],
    [
      '재전사 409',
      'job-rerun',
      { ok: false, message: 'transcribe-synthetic: 재전사하지 않았습니다.' },
      { status: '', alert: 'transcribe-synthetic: 재전사하지 않았습니다.' },
    ],
  ])(
    '%s 뒤 그 행이 목록에서 빠져도 결과 문구는 목록 수준 폼(%s)의 해당 역할 요소 안에 남는다',
    (_label, formId, state, expected) => {
      action.state = state
      const html = renderList([], 'failed')
      expect(html).toContain('해당 조건의 영상이 없습니다.')
      const form = findFormMarkup(html, formId)
      expect({
        status: findRoleTexts(form, 'status'),
        alert: findRoleTexts(form, 'alert'),
      }).toEqual({ status: [expected.status], alert: [expected.alert] })
    },
  )

  it('결과 전에도 status·alert 영역을 비워 둔 채 그린다', () => {
    const html = renderList([])
    expect(html).toContain('role="status"')
    expect(html).toContain('role="alert"')
  })

  it('조회 실패는 목록 대신 오류 안내(alert)로 보여준다', () => {
    const html = renderToStaticMarkup(
      createElement(JobList, {
        result: { ok: false, failure: 'unreachable', message: '합성 안내' },
        filter: 'all',
        retryAction: async () => undefined,
        rerunAction: async () => undefined,
      }),
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('합성 안내')
    expect(html).not.toContain('영상 처리 상태')
  })

  it('영상 ID는 결과 상세 화면 링크다', () => {
    const html = renderList([createRow({})])
    expect(html).toContain(`href="/admin/jobs/${VIDEO_ID}"`)
  })

  it('현재 필터 탭에만 aria-current=page를 둔다', () => {
    const html = renderList([], 'failed')
    expect(html).toContain('aria-label="영상 처리 상태"')
    const currentTabs = [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>([^<]*)<\/a>/g)]
    expect(currentTabs.map((match) => match[1])).toEqual(['실패'])
  })
})

/** 주어진 id 폼의 안쪽 마크업(속성 순서 무관). 없으면 빈 문자열 */
function findFormMarkup(html: string, formId: string): string {
  const form = [...html.matchAll(FORM_PATTERN)].find((match) => match[1].includes(`id="${formId}"`))
  return form?.[2] ?? ''
}

/** 마크업에서 role이 같은 문단들의 글자(속성 순서 무관) */
function findRoleTexts(markup: string, role: string): string[] {
  return [...markup.matchAll(PARAGRAPH_PATTERN)]
    .filter((match) => match[1].includes(`role="${role}"`))
    .map((match) => match[2])
}

function renderList(items: AdminVideoJobs[], filter: 'all' | 'failed' = 'all'): string {
  return renderToStaticMarkup(
    createElement(JobList, {
      result: { ok: true, body: { items } },
      filter,
      retryAction: async () => undefined,
      rerunAction: async () => undefined,
    }),
  )
}

function createRow(fields: Partial<AdminVideoJobs>): AdminVideoJobs {
  return {
    videoId: VIDEO_ID,
    title: '합성 영상',
    transcribe: createJob('transcribe', {}),
    summarize: null,
    transcriptRepetition: null,
    updatedAt: UPDATED_AT,
    ...fields,
  }
}

function createJob(kind: 'transcribe' | 'summarize', fields: Partial<AdminJob>): AdminJob {
  return {
    jobKey: `${kind}-synthetic`,
    state: 'QUEUED',
    generation: 1,
    attempt: 1,
    failureKind: null,
    failureStage: null,
    ...fields,
  }
}
