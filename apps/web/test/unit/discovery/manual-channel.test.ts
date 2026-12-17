import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addManualChannelAction } from '../../../src/app/admin/(protected)/channels/actions'
import { ManualChannelForm } from '../../../src/features/discovery/components/ManualChannelForm'
import {
  type ManualChannelFormState,
  readManualChannelForm,
} from '../../../src/features/discovery/model/manual-channel-form'

const TOKEN = 'synthetic-admin-token'
const INPUT = 'https://m.youtube.com/@synthetic/videos'
const NOTE = '합성 메모'
const CHANNEL = { channelId: 'UCabcdefghijklmnopqrstuv', title: '합성 채널' }
const next = vi.hoisted(() => ({
  getCookie: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`)
  }),
  revalidatePath: vi.fn(),
}))
const render = vi.hoisted(() => ({ state: undefined as ManualChannelFormState | undefined }))

vi.mock('next/headers', () => ({ cookies: async () => ({ get: next.getCookie }) }))
vi.mock('next/navigation', () => ({ redirect: next.redirect }))
vi.mock('next/cache', () => ({ revalidatePath: next.revalidatePath }))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useActionState: () => [render.state, () => {}, false],
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  render.state = undefined
})

describe('직접 추가 폼 읽기', () => {
  it('채널 입력과 메모를 유지하고 확인은 명시한 경우에만 전송한다', () => {
    const form = manualForm()
    expect(readManualChannelForm(form)).toEqual({ input: INPUT, note: NOTE })
    form.set('confirmRejected', 'true')
    expect(readManualChannelForm(form)).toEqual({ input: INPUT, note: NOTE, confirmRejected: true })
  })

  it('메모를 생략할 수 있고 채널 입력은 문자열이어야 한다', () => {
    const form = manualForm()
    form.delete('note')
    expect(readManualChannelForm(form)).toEqual({ input: INPUT })
    form.set('input', new File(['synthetic'], 'synthetic.txt'))
    expect(readManualChannelForm(form)).toBeNull()
  })
})

describe('직접 추가 서버 액션', () => {
  it('확인한 입력을 인증과 함께 제출하고 승인 목록을 갱신한다', async () => {
    const fetchMock = stubApiResponse(Response.json({ ...CHANNEL, result: 'approved' }))
    const form = manualForm()
    form.set('confirmRejected', 'true')
    const state = await addManualChannelAction(undefined, form)

    const [url, request] = fetchMock.mock.calls[0]
    expect(new URL(String(url)).pathname).toBe('/admin/discovery/channels/manual')
    expect(request?.method).toBe('POST')
    expect(request?.body).toBe(JSON.stringify({ input: INPUT, note: NOTE, confirmRejected: true }))
    expect(new Headers(request?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(next.revalidatePath).toHaveBeenCalledWith('/admin/channels')
    expect(state).toEqual({
      ok: true,
      message: '합성 채널 채널을 승인했습니다. 영상 수집이 시작됩니다.',
    })
  })

  it('이미 승인된 채널임을 표시한다', async () => {
    stubApiResponse(Response.json({ ...CHANNEL, result: 'already_approved' }))
    expect(await addManualChannelAction(undefined, manualForm())).toEqual({
      ok: true,
      message: '이미 승인된 채널입니다.',
    })
  })

  it.each([
    [400, '핸들(@…)이나 채널 ID(UC…)로 입력해 주세요'],
    [404, '채널을 찾을 수 없습니다'],
  ])('%s 실패에 해당하는 메시지를 반환한다', async (status, message) => {
    stubApiResponse(new Response(null, { status }))
    expect(await addManualChannelAction(undefined, manualForm())).toEqual({ ok: false, message })
  })

  it('이전 거절 응답의 제목으로 확인을 요청하고 제출 내용을 유지한다', async () => {
    stubApiResponse(Response.json({ ...CHANNEL, code: 'PREVIOUSLY_REJECTED' }, { status: 409 }))
    expect(await addManualChannelAction(undefined, manualForm())).toEqual({
      ok: false,
      message: '합성 채널은 이전에 거절한 채널입니다. 승인으로 바꿀까요?',
      confirmation: { input: INPUT, note: NOTE },
    })
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('API에서 세션을 거부하면 로그인으로 보낸다', async () => {
    stubApiResponse(new Response(null, { status: 401 }))
    await expect(addManualChannelAction(undefined, manualForm())).rejects.toThrow(
      'redirect:/admin/login',
    )
  })
})

describe('직접 추가 폼 렌더', () => {
  it('이전 거절을 확인할 때만 변경 버튼과 이전 입력을 표시한다', () => {
    expect(renderForm()).not.toContain('승인으로 변경')
    render.state = {
      ok: false,
      message: '이전 거절 확인이 필요합니다.',
      confirmation: { input: INPUT, note: NOTE },
    }
    const html = renderForm()
    expect(html).toContain('승인으로 변경')
    expect(html).toContain('name="confirmRejected"')
    expect(html).toContain(`value="${INPUT}"`)
    expect(html).toContain(`value="${NOTE}"`)
    expect(html).toContain('role="alert"')
  })
})

function manualForm(): FormData {
  const form = new FormData()
  form.set('input', INPUT)
  form.set('note', NOTE)
  return form
}

function stubApiResponse(response: Response) {
  next.getCookie.mockReturnValue({ value: TOKEN })
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderForm(): string {
  return renderToStaticMarkup(createElement(ManualChannelForm, { action: addManualChannelAction }))
}
