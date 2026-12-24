import type {
  AdminJobListResponse,
  AdminJobRerunResponse,
  AdminJobRetryResponse,
  SubmitJobResponse,
} from '@aitube/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  rerunJobAction,
  retryJobAction,
  submitJobAction,
} from '../../../src/app/admin/(protected)/jobs/actions'
import {
  fetchJobList,
  saveJobRerun,
  saveJobRetry,
  saveTranscribeJob,
} from '../../../src/features/pipeline/api/pipeline-jobs'

const BASE_URL = 'http://api.test'
const TOKEN = 'synthetic-session-token-0001'
const VIDEO_ID = 'Ab3_dE-fGhI'
const TRANSCRIBE_KEY = `transcribe-${VIDEO_ID}-large-v3`
/** 요약 jobKey는 요약 모델 부분이 이미 encodeURIComponent 결과라 '%3A'를 담는다 */
const SUMMARIZE_KEY = `summarize-${VIDEO_ID}-large-v3--synthetic%3Amodel`
const LIST: AdminJobListResponse = { items: [], total: 0, page: 2, size: 10 }
const RETRIED: AdminJobRetryResponse = { jobKey: SUMMARIZE_KEY, generation: 2 }
const NOT_FAILED_MESSAGE = '이미 실패 상태가 아니라 재시도하지 않았습니다. 목록을 갱신했습니다.'
const RERUN: AdminJobRerunResponse = { jobKey: TRANSCRIBE_KEY, generation: 2 }
const NOT_RERUNNABLE_MESSAGE =
  '완료·실패한 전사가 아니거나 요약이 진행 중이라 재전사하지 않았습니다. 목록을 갱신했습니다.'

// 실제 서버 액션을 실행하기 위한 Next 경계만 가짜로 둔다
const next = vi.hoisted(() => ({
  token: 'synthetic-session-token-0001' as string | undefined,
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`)
  }),
  revalidatePath: vi.fn(),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'aitube_admin_session' && next.token ? { value: next.token } : undefined,
  }),
}))
vi.mock('next/navigation', () => ({ redirect: next.redirect }))
vi.mock('next/cache', () => ({ revalidatePath: next.revalidatePath }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  next.token = TOKEN
  next.redirect.mockClear()
  next.revalidatePath.mockReset()
})

describe('잡 목록 조회(fetchJobList)', () => {
  it('필터·정렬·쪽 크기·쪽을 쿼리로 붙여 목록 경로를 조회한다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(LIST))
    vi.stubGlobal('fetch', fetchMock)

    const query = { status: 'failed', sort: 'views', size: 10, page: 2 } as const
    expect(await fetchJobList(TOKEN, query)).toEqual({ ok: true, body: LIST })
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `${BASE_URL}/admin/pipeline/jobs?status=failed&sort=views&size=10&page=2`,
    )
  })
})

describe('전사 잡 제출(saveTranscribeJob)', () => {
  it('영상 ID와 고정 Whisper 모델(large-v3)만 POST한다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const created: SubmitJobResponse = { jobKey: TRANSCRIBE_KEY, created: true }
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(created, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await saveTranscribeJob(TOKEN, VIDEO_ID)).toEqual({ ok: true, body: created })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/pipeline/jobs`)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ videoId: VIDEO_ID, whisperModel: 'large-v3' })
  })

  it('400은 영상 ID 형식 안내로 돌려준다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 400 })),
    )
    expect(await saveTranscribeJob(TOKEN, VIDEO_ID)).toEqual({
      ok: false,
      failure: 'http',
      status: 400,
      message: '영상 ID 형식이 올바르지 않습니다.',
    })
  })
})

describe('잡 재시도(saveJobRetry)', () => {
  it('요약 jobKey를 경로 조각으로 한 번 인코딩해 POST한다(%3A → %253A)', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(RETRIED))
    vi.stubGlobal('fetch', fetchMock)

    expect(await saveJobRetry(TOKEN, SUMMARIZE_KEY)).toEqual({ ok: true, body: RETRIED })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(
      `${BASE_URL}/admin/pipeline/jobs/summarize-${VIDEO_ID}-large-v3--synthetic%253Amodel/retry`,
    )
    expect(init?.method).toBe('POST')
  })

  it('409는 FAILED가 아니라는 안내로 돌려준다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 409 })),
    )
    expect(await saveJobRetry(TOKEN, SUMMARIZE_KEY)).toEqual({
      ok: false,
      failure: 'http',
      status: 409,
      message: NOT_FAILED_MESSAGE,
    })
  })
})

describe('재전사(saveJobRerun)', () => {
  it('jobKey를 경로 조각으로 한 번 인코딩해 rerun 경로로 POST한다(%3A → %253A)', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(RERUN))
    vi.stubGlobal('fetch', fetchMock)

    expect(await saveJobRerun(TOKEN, SUMMARIZE_KEY)).toEqual({ ok: true, body: RERUN })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(
      `${BASE_URL}/admin/pipeline/jobs/summarize-${VIDEO_ID}-large-v3--synthetic%253Amodel/rerun`,
    )
    expect(init?.method).toBe('POST')
  })

  it('409는 재전사할 수 없다는 안내로 돌려준다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 409 })),
    )
    expect(await saveJobRerun(TOKEN, TRANSCRIBE_KEY)).toEqual({
      ok: false,
      failure: 'http',
      status: 409,
      message: NOT_RERUNNABLE_MESSAGE,
    })
  })
})

describe('제출 서버 액션(submitJobAction)', () => {
  it.each([
    [201, true, `${VIDEO_ID} 전사를 요청했습니다.`],
    [200, false, `${VIDEO_ID}은 이미 요청된 영상입니다. 목록에서 상태를 확인하세요.`],
  ])(
    '응답 %i(created=%s)를 구분해 안내하고 세션 토큰으로 보낸 뒤 목록을 다시 그린다',
    async (status, created, message) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ jobKey: TRANSCRIBE_KEY, created }, { status }))
      vi.stubGlobal('fetch', fetchMock)

      const result = await submitJobAction(
        undefined,
        createForm({ video: `https://youtu.be/${VIDEO_ID}` }),
      )
      expect(result).toEqual({ ok: true, message })
      expect(JSON.stringify(result)).not.toContain(TOKEN)
      expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
        authorization: `Bearer ${TOKEN}`,
      })
      expect(next.revalidatePath.mock.calls).toEqual([['/admin/jobs']])
    },
  )

  it('영상 ID를 뽑지 못하면 API를 부르지 않고 안내한다', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    expect(
      await submitJobAction(undefined, createForm({ video: 'https://www.youtube.com/@synthetic' })),
    ).toEqual({
      ok: false,
      message: '영상 링크(watch·shorts·youtu.be) 또는 11자 영상 ID를 입력하세요.',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('세션 쿠키가 없거나 API가 401이면 로그인으로 보낸다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })),
    )
    await expect(submitJobAction(undefined, createForm({ video: VIDEO_ID }))).rejects.toThrow(
      'redirect:/admin/login',
    )
    next.token = undefined
    await expect(submitJobAction(undefined, createForm({ video: VIDEO_ID }))).rejects.toThrow(
      'redirect:/admin/login',
    )
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })
})

describe('재시도 서버 액션(retryJobAction)', () => {
  it('성공하면 어느 잡인지 담아 안내하고 목록을 다시 그린다', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json(RETRIED)))
    const result = await retryJobAction(undefined, createForm({ jobKey: SUMMARIZE_KEY }))
    expect(result).toEqual({ ok: true, message: `${SUMMARIZE_KEY}: 다시 대기열에 넣었습니다.` })
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(next.revalidatePath.mock.calls).toEqual([['/admin/jobs']])
  })

  it('409는 안내 문구와 함께 목록을 다시 그리고, 다른 실패는 다시 그리지 않는다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 409 })),
    )
    expect(await retryJobAction(undefined, createForm({ jobKey: SUMMARIZE_KEY }))).toEqual({
      ok: false,
      message: `${SUMMARIZE_KEY}: ${NOT_FAILED_MESSAGE}`,
    })
    expect(next.revalidatePath.mock.calls).toEqual([['/admin/jobs']])

    next.revalidatePath.mockReset()
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('synthetic')))
    expect(await retryJobAction(undefined, createForm({ jobKey: SUMMARIZE_KEY }))).toMatchObject({
      ok: false,
    })
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('세션 쿠키가 없거나 API가 401이면 로그인으로 보낸다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })),
    )
    await expect(retryJobAction(undefined, createForm({ jobKey: SUMMARIZE_KEY }))).rejects.toThrow(
      'redirect:/admin/login',
    )
    next.token = undefined
    await expect(retryJobAction(undefined, createForm({ jobKey: SUMMARIZE_KEY }))).rejects.toThrow(
      'redirect:/admin/login',
    )
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })
})

describe('재전사 서버 액션(rerunJobAction)', () => {
  it('성공하면 어느 전사인지와 새 세대를 담아 안내하고 목록을 다시 그린다', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json(RERUN)))
    const result = await rerunJobAction(undefined, createForm({ jobKey: TRANSCRIBE_KEY }))
    expect(result).toEqual({
      ok: true,
      message: `${TRANSCRIBE_KEY}: 재전사를 대기열에 넣었습니다(2차).`,
    })
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(next.revalidatePath.mock.calls).toEqual([['/admin/jobs']])
  })

  it('409는 안내 문구와 함께 목록을 다시 그리고, 다른 실패는 다시 그리지 않는다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 409 })),
    )
    expect(await rerunJobAction(undefined, createForm({ jobKey: TRANSCRIBE_KEY }))).toEqual({
      ok: false,
      message: `${TRANSCRIBE_KEY}: ${NOT_RERUNNABLE_MESSAGE}`,
    })
    expect(next.revalidatePath.mock.calls).toEqual([['/admin/jobs']])

    next.revalidatePath.mockReset()
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('synthetic')))
    expect(await rerunJobAction(undefined, createForm({ jobKey: TRANSCRIBE_KEY }))).toMatchObject({
      ok: false,
    })
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('세션 쿠키가 없거나 API가 401이면 로그인으로 보낸다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })),
    )
    await expect(rerunJobAction(undefined, createForm({ jobKey: TRANSCRIBE_KEY }))).rejects.toThrow(
      'redirect:/admin/login',
    )
    next.token = undefined
    await expect(rerunJobAction(undefined, createForm({ jobKey: TRANSCRIBE_KEY }))).rejects.toThrow(
      'redirect:/admin/login',
    )
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })
})

function createForm(fields: Record<string, string>): FormData {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return formData
}
