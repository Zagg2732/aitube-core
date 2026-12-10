import type {
  DiscoveryPreviewChannel,
  HumanReview,
  HumanReviewRequest,
  HumanReviewResult,
} from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  loadReviewHistoryAction,
  reviewChannelAction,
} from '../../../src/app/admin/(protected)/discovery/actions'
import {
  fetchReviewHistory,
  type ReviewFormState,
  readReviewForm,
  resolveNextRequestKey,
  saveChannelReview,
} from '../../../src/features/discovery/api/discovery-review'
import { ChannelCard } from '../../../src/features/discovery/components/ChannelCard'

type FetchOutcome = number | Error

/** 기본으로 닫힌 <details> */
const CLOSED_DETAILS_PATTERN = /<details(?![^>]*open)/
/** reasonCode 입력 태그 */
const REASON_CODE_INPUT_PATTERN = /<input[^>]*name="reasonCode"[^>]*>/
/** 화면에 나오면 안 되는 검토자 필드 */
const REVIEWER_FIELD_PATTERN = /reviewedBy|adminId/
/** 비활성 버튼 */
const DISABLED_BUTTON_PATTERN = /<button[^>]*disabled/

const BASE_URL = 'http://api.test'
const TOKEN = 'synthetic-session-token-0001'
const CHANNEL_ID = `UC${'p'.repeat(22)}`
const REQUEST_KEY = '11111111-1111-4111-8111-111111111111'
const NEXT_KEYS = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
const APPROVED_REVIEW: HumanReviewRequest = {
  requestKey: REQUEST_KEY,
  status: 'approved',
  reasonCode: 'TOPIC_FIT',
}
const SAVED: HumanReviewResult = {
  channelId: CHANNEL_ID,
  requestKey: REQUEST_KEY,
  status: 'approved',
  reasonCode: 'TOPIC_FIT',
  reasonText: null,
  reviewedBy: 'synthetic-admin',
  reviewedAt: '2026-12-06T00:00:00.000Z',
}
const HISTORY = { channelId: CHANNEL_ID, items: [SAVED] }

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
  next.token = TOKEN
  next.redirect.mockClear()
  next.revalidatePath.mockReset()
})

describe('판정 폼 읽기(readReviewForm)', () => {
  it('상태에 맞는 사유 코드와 직접 작성 사유를 담고, 관리자 식별자 필드는 무시한다', () => {
    expect(
      readReviewForm(
        createForm({
          status: 'rejected',
          reasonCode: 'TOPIC_MISMATCH',
          reasonText: ' 메모 ',
          reviewedBy: 'x',
        }),
      ),
    ).toEqual({
      ok: true,
      channelId: CHANNEL_ID,
      review: {
        requestKey: REQUEST_KEY,
        status: 'rejected',
        reasonCode: 'TOPIC_MISMATCH',
        reasonText: ' 메모 ',
      },
    })
    expect(readReviewForm(createForm({ status: 'on_hold', reasonText: '메모' }))).toMatchObject({
      ok: true,
      review: { status: 'on_hold', reasonText: '메모' },
    })
  })

  it.each([
    ['사유가 없음', { status: 'approved' }],
    ['직접 작성 사유가 공백뿐', { status: 'approved', reasonText: '   ' }],
    ['상태와 맞지 않는 사유 코드뿐', { status: 'approved', reasonCode: 'TOPIC_MISMATCH' }],
    ['알 수 없는 상태', { status: 'pass', reasonCode: 'TOPIC_FIT' }],
  ])('%s이면 저장 요청을 만들지 않는다', (_label, fields) => {
    expect(readReviewForm(createForm(fields)).ok).toBe(false)
  })
})

describe('판정 저장 API 호출(saveChannelReview)', () => {
  it('관리자 세션 헤더로 POST하고 성공 본문을 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(SAVED, { status: 201 }))

    expect(
      await saveChannelReview(CHANNEL_ID, APPROVED_REVIEW, {
        token: TOKEN,
        baseUrl: BASE_URL,
        fetchImpl,
      }),
    ).toEqual({ ok: true, data: SAVED })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/discovery/channels/${CHANNEL_ID}/review`)
    expect(init).toMatchObject({
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      cache: 'no-store',
    })
    expect(JSON.parse(String(init?.body))).toEqual(APPROVED_REVIEW)
  })

  it('세션 토큰이 없으면 요청하지 않는다', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    expect(
      await saveChannelReview(CHANNEL_ID, APPROVED_REVIEW, { baseUrl: BASE_URL, fetchImpl }),
    ).toMatchObject({ unauthorized: true })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    [401, { ok: false, unauthorized: true }],
    [400, { ok: false, message: '판정 또는 사유가 올바르지 않습니다.' }],
    [404, { ok: false, message: '발굴 후보 채널을 찾을 수 없습니다.' }],
    [409, { ok: false, renewKey: true }],
    [new Error('synthetic'), { ok: false }],
  ])('응답 %s를 구분해 돌려준다', async (outcome, expected) => {
    expect(
      await saveChannelReview(CHANNEL_ID, APPROVED_REVIEW, {
        token: TOKEN,
        baseUrl: BASE_URL,
        fetchImpl: createFetch(outcome),
      }),
    ).toMatchObject(expected)
  })
})

describe('판정 저장 서버 액션(reviewChannelAction)', () => {
  it('세션 쿠키로 저장한 뒤 1차·2차 판정 화면을 다시 그리게 하고 저장한 키를 돌려준다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(SAVED, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(
      await reviewChannelAction(
        undefined,
        createForm({ status: 'approved', reasonCode: 'TOPIC_FIT' }),
      ),
    ).toEqual({ ok: true, message: '저장했습니다.', retiredKey: REQUEST_KEY })
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` })
    expect(next.revalidatePath.mock.calls.map(([path]) => path)).toEqual([
      '/admin/discovery',
      '/admin/review',
    ])
  })

  it('세션 쿠키가 없거나 API가 401이면 로그인으로 보낸다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })),
    )
    await expect(
      reviewChannelAction(undefined, createForm({ status: 'approved', reasonCode: 'TOPIC_FIT' })),
    ).rejects.toThrow('redirect:/admin/login')
    next.token = undefined
    await expect(
      reviewChannelAction(undefined, createForm({ status: 'approved' })),
    ).rejects.toThrow('redirect:/admin/login')
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('잘못된 입력은 API를 부르지 않고, 409는 자동 재시도 없이 제출한 키를 폐기한다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 409 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await reviewChannelAction(undefined, createForm({ status: 'approved' }))).toMatchObject({
      ok: false,
    })
    expect(fetchMock).not.toHaveBeenCalled()

    expect(
      await reviewChannelAction(undefined, createForm({ status: 'on_hold', reasonText: '메모' })),
    ).toEqual({
      ok: false,
      message: '이미 다른 판정에 쓰인 요청입니다. 다시 저장하세요.',
      retiredKey: REQUEST_KEY,
    })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('결과를 모르는 실패(연결 오류)는 retiredKey가 없어 같은 키로 다시 저장한다', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('synthetic')))
    const result = await reviewChannelAction(
      undefined,
      createForm({ status: 'approved', reasonCode: 'TOPIC_FIT' }),
    )
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty('retiredKey')
  })
})

describe('다음 제출 키(resolveNextRequestKey)', () => {
  it('처음에는 새 키를 만들고, 응답이 없으면 그대로 둔다', () => {
    const createKey = createKeySequence()
    const first = resolveNextRequestKey(null, undefined, createKey)
    expect(first).toBe(NEXT_KEYS[0])
    expect(resolveNextRequestKey(first, undefined, createKey)).toBe(first)
  })

  it.each<[string, ReviewFormState]>([
    ['409', { ok: false, message: '충돌', retiredKey: REQUEST_KEY }],
    ['성공', { ok: true, message: '저장', retiredKey: REQUEST_KEY }],
  ])(
    '%s 응답으로 새 키를 한 번 만들고, 같은 상태로 다시 불러도 다시 바꾸지 않는다',
    (_label, state) => {
      const createKey = createKeySequence()
      const renewed = resolveNextRequestKey(REQUEST_KEY, state, createKey)
      expect(renewed).toBe(NEXT_KEYS[0])
      expect(resolveNextRequestKey(renewed, state, createKey)).toBe(renewed)
    },
  )

  it('결과를 모르는 실패나 이전 키를 폐기한 응답은 현재 키를 유지한다', () => {
    const createKey = createKeySequence()
    const current = NEXT_KEYS[0]
    expect(resolveNextRequestKey(current, { ok: false, message: '연결 실패' }, createKey)).toBe(
      current,
    )
    expect(
      resolveNextRequestKey(
        current,
        { ok: false, message: '충돌', retiredKey: REQUEST_KEY },
        createKey,
      ),
    ).toBe(current)
  })
})

describe('채널 카드의 관리자 판정 표시', () => {
  it('1차 거절 카드에는 판정 폼이 없고(보기만) 이력·원본 링크는 남으며, 대상 카드에는 폼이 있다', () => {
    const reject = renderCard({ ...createChannel(SAVED), decision: 'reject', humanReviewCount: 2 })
    expect(reject).not.toContain('<form')
    expect(reject).not.toContain('name="status"')
    expect(reject).toContain('판정 이력 (2건)')
    expect(reject).toContain('관리자 판정: <strong>승인</strong>')
    expect(reject).toContain(`href="/admin/discovery/raw/${CHANNEL_ID}"`)
    expect(renderCard({ ...createChannel(SAVED), decision: 'review' })).toContain('<form')
  })

  it('판정 이력 영역은 이력이 있을 때만 "판정 이력 (N건)"으로 접혀 보이고, 0건이면 숨긴다', () => {
    const html = renderCard({ ...createChannel(SAVED), humanReviewCount: 3 })
    expect(html).toContain('판정 이력 (3건)')
    expect(html).toMatch(CLOSED_DETAILS_PATTERN)
    expect(renderCard(createChannel(null))).not.toContain('판정 이력')
  })

  it('기록이 없으면 미검토, 있으면 최신 상태·사전 사유·직접 작성 사유·작성자를 보여주고 자동 판정 사유도 그대로 둔다', () => {
    expect(renderCard(createChannel(null))).toContain('관리자 판정: 미검토')
    const html = renderCard(
      createChannel({
        ...SAVED,
        status: 'rejected',
        reasonCode: 'TOPIC_MISMATCH',
        reasonText: '합성 메모',
      }),
    )
    expect(html).toContain('<strong>거절</strong>')
    expect(html).toContain('주제 불일치 / 합성 메모')
    expect(html).toContain('synthetic-admin')
    expect(html).toContain('LOW_VIDEO_COUNT')
  })

  it('판정 폼은 세 상태와 상태에 맞는 사전 사유·직접 작성 칸을 주고, 관리자 식별자 입력은 없다', () => {
    const html = renderCard(createChannel(null))
    for (const value of ['approved', 'on_hold', 'rejected']) {
      expect(html).toMatch(new RegExp(`<input[^>]*name="status"[^>]*value="${value}"`))
    }
    const reasonCode = html.match(REASON_CODE_INPUT_PATTERN)?.[0] ?? ''
    expect(reasonCode).toContain('value="TOPIC_FIT"')
    expect(reasonCode).toContain('checked')
    expect(html).toContain('name="reasonText"')
    expect(html).toContain(`name="channelId" value="${CHANNEL_ID}"`)
    expect(html).not.toMatch(REVIEWER_FIELD_PATTERN)
    // 키는 브라우저에서 만들 때까지 저장 버튼을 막는다(서버 렌더 값 불일치 방지)
    expect(html).toMatch(DISABLED_BUTTON_PATTERN)
    expect(renderCard(createChannel(null), { withForm: false })).not.toContain('<form')
  })
})

describe('판정 이력 조회(fetchReviewHistory·loadReviewHistoryAction)', () => {
  it('관리자 세션 헤더·no-store로 이력 경로를 조회하고 본문을 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(HISTORY))
    expect(
      await fetchReviewHistory(CHANNEL_ID, { token: TOKEN, baseUrl: BASE_URL, fetchImpl }),
    ).toEqual({ ok: true, data: HISTORY })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/discovery/channels/${CHANNEL_ID}/reviews`)
    expect(init).toEqual({ headers: { authorization: `Bearer ${TOKEN}` }, cache: 'no-store' })
  })

  it('세션 토큰이 없으면 요청하지 않는다', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    expect(await fetchReviewHistory(CHANNEL_ID, { baseUrl: BASE_URL, fetchImpl })).toMatchObject({
      unauthorized: true,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    [401, { ok: false, message: '관리자 로그인이 필요합니다.', unauthorized: true }],
    [404, { ok: false, message: '발굴 후보 채널을 찾을 수 없습니다.' }],
    [400, { ok: false, message: '발굴 후보 채널을 찾을 수 없습니다.' }],
    [500, { ok: false, message: 'API가 오류 상태코드(500)를 반환했습니다.' }],
    [new Error('synthetic'), { ok: false, message: 'API에 연결할 수 없습니다.' }],
  ])('응답 %s를 구분해 돌려준다', async (outcome, expected) => {
    expect(
      await fetchReviewHistory(CHANNEL_ID, {
        token: TOKEN,
        baseUrl: BASE_URL,
        fetchImpl: createFetch(outcome),
      }),
    ).toEqual(expected)
  })

  it('서버 액션은 쿠키 세션으로 조회해 이력 행만 돌려주고(토큰 미포함), 세션이 없거나 401이면 로그인으로 보낸다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(HISTORY))
    vi.stubGlobal('fetch', fetchMock)
    const result = await loadReviewHistoryAction(CHANNEL_ID)
    expect(result).toEqual({ ok: true, items: [SAVED] })
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ authorization: `Bearer ${TOKEN}` })

    vi.stubGlobal('fetch', createFetch(404))
    expect(await loadReviewHistoryAction(CHANNEL_ID)).toEqual({
      ok: false,
      message: '발굴 후보 채널을 찾을 수 없습니다.',
    })

    vi.stubGlobal('fetch', createFetch(401))
    await expect(loadReviewHistoryAction(CHANNEL_ID)).rejects.toThrow('redirect:/admin/login')
    next.token = undefined
    await expect(loadReviewHistoryAction(CHANNEL_ID)).rejects.toThrow('redirect:/admin/login')
  })
})

function createForm(fields: Record<string, string>): FormData {
  const formData = new FormData()
  for (const [name, value] of Object.entries({
    channelId: CHANNEL_ID,
    requestKey: REQUEST_KEY,
    ...fields,
  })) {
    formData.set(name, value)
  }
  return formData
}

/** 상태 숫자는 빈 JSON 응답, Error는 연결 실패 */
function createFetch(outcome: FetchOutcome) {
  return vi.fn<typeof fetch>(async () => {
    if (outcome instanceof Error) throw outcome
    return new Response('{}', { status: outcome })
  })
}

/** 부를 때마다 NEXT_KEYS를 차례로 내준다(다시 발급하면 결과 키가 달라진다) */
function createKeySequence(): () => string {
  let index = 0
  return () => {
    const key = NEXT_KEYS[index]
    index += 1
    return key
  }
}

function createChannel(humanReview: HumanReview | null): DiscoveryPreviewChannel {
  return {
    channelId: CHANNEL_ID,
    title: '합성 채널',
    customUrl: null,
    thumbnailUrl: null,
    description: '',
    publishedAt: null,
    country: null,
    defaultLanguage: null,
    subscriberCount: 5000,
    hiddenSubscriberCount: false,
    videoCount: 10,
    viewCount: null,
    uploadsPlaylistId: null,
    decision: 'review',
    reasons: ['LOW_VIDEO_COUNT'],
    signals: { categoryHints: [], matchedKeywords: [], subscriberTier: '1k_to_10k', flags: [] },
    ruleVersion: 'v1',
    evaluatedAt: '2026-12-05T01:00:00.000Z',
    lastFetchedAt: '2026-12-05T01:00:00.000Z',
    recentVideos: [],
    humanReview,
    humanReviewCount: humanReview ? 1 : 0,
  }
}

function renderCard(channel: DiscoveryPreviewChannel, { withForm = true } = {}): string {
  return renderToStaticMarkup(
    createElement(ChannelCard, {
      channel,
      reviewAction: withForm ? async () => undefined : undefined,
      historyAction: async () => ({ ok: true as const, items: [] }),
    }),
  )
}
