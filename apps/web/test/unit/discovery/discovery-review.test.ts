import type { DiscoveryPreviewChannel, HumanReviewResult } from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  loadReviewHistoryAction,
  reviewChannelAction,
} from '../../../src/app/admin/(protected)/discovery/actions'
import {
  fetchReviewHistory,
  nextRequestKey,
  type ReviewFormState,
  readReviewForm,
  saveChannelReview,
} from '../../../src/features/discovery/api/discovery-review'
import { ChannelCard } from '../../../src/features/discovery/components/ChannelCard'

// 실제 서버 액션을 실행하기 위한 Next 경계만 가짜로 둔다. '@/' 별칭은 Vitest 설정에 없어 실제 모듈로 연결한다.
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
vi.mock(
  '@/features/admin-auth/api/admin-auth',
  () => import('../../../src/features/admin-auth/api/admin-auth'),
)
vi.mock(
  '@/features/discovery/api/discovery-review',
  () => import('../../../src/features/discovery/api/discovery-review'),
)

const BASE_URL = 'http://api.test'
const token = 'synthetic-session-token-0001'
const channelId = `UC${'p'.repeat(22)}`
const requestKey = '11111111-1111-4111-8111-111111111111'

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries({ channelId, requestKey, ...fields })) {
    data.set(name, value)
  }
  return data
}

const saved: HumanReviewResult = {
  channelId,
  requestKey,
  status: 'approved',
  reasonCode: 'TOPIC_FIT',
  reasonText: null,
  reviewedBy: 'synthetic-admin',
  reviewedAt: '2026-12-06T00:00:00.000Z',
}

afterEach(() => {
  vi.unstubAllGlobals()
  next.token = token
  next.redirect.mockClear()
  next.revalidatePath.mockReset()
})

describe('판정 폼 읽기(readReviewForm)', () => {
  it('상태에 맞는 사유 코드와 직접 작성 사유를 담고, 관리자 식별자 필드는 무시한다', () => {
    expect(
      readReviewForm(
        form({
          status: 'rejected',
          reasonCode: 'TOPIC_MISMATCH',
          reasonText: ' 메모 ',
          reviewedBy: 'x',
        }),
      ),
    ).toEqual({
      ok: true,
      channelId,
      review: {
        requestKey,
        status: 'rejected',
        reasonCode: 'TOPIC_MISMATCH',
        reasonText: ' 메모 ',
      },
    })
    expect(readReviewForm(form({ status: 'on_hold', reasonText: '메모' }))).toMatchObject({
      ok: true,
      review: { status: 'on_hold', reasonText: '메모' },
    })
  })

  it('사유가 없거나 공백뿐이거나 상태와 맞지 않는 코드뿐이면 저장 요청을 만들지 않는다', () => {
    for (const fields of [
      { status: 'approved' },
      { status: 'approved', reasonText: '   ' },
      { status: 'approved', reasonCode: 'TOPIC_MISMATCH' },
      { status: 'pass', reasonCode: 'TOPIC_FIT' },
    ] as Record<string, string>[]) {
      expect(readReviewForm(form(fields)).ok).toBe(false)
    }
  })
})

describe('판정 저장 API 호출(saveChannelReview)', () => {
  it('관리자 세션 헤더로 POST하고 성공 본문을 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(saved, { status: 201 }))
    const review = { requestKey, status: 'approved' as const, reasonCode: 'TOPIC_FIT' as const }

    expect(
      await saveChannelReview(channelId, review, { token, baseUrl: BASE_URL, fetchImpl }),
    ).toEqual({
      ok: true,
      data: saved,
    })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/discovery/channels/${channelId}/review`)
    expect(init).toMatchObject({
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
    expect(JSON.parse(String(init?.body))).toEqual(review)
  })

  it('토큰이 없으면 요청하지 않고, 401·400·404·409·연결 실패를 구분한다', async () => {
    const review = { requestKey, status: 'approved' as const, reasonCode: 'TOPIC_FIT' as const }
    const call = (status: number | Error) =>
      saveChannelReview(channelId, review, {
        token,
        baseUrl: BASE_URL,
        fetchImpl: vi.fn<typeof fetch>(async () => {
          if (status instanceof Error) throw status
          return new Response('{}', { status })
        }),
      })
    expect(await saveChannelReview(channelId, review, { baseUrl: BASE_URL })).toMatchObject({
      unauthorized: true,
    })
    expect(await call(401)).toMatchObject({ ok: false, unauthorized: true })
    expect(await call(400)).toMatchObject({
      ok: false,
      message: '판정 또는 사유가 올바르지 않습니다.',
    })
    expect(await call(404)).toMatchObject({
      ok: false,
      message: '발굴 후보 채널을 찾을 수 없습니다.',
    })
    expect(await call(409)).toMatchObject({ ok: false, renewKey: true })
    expect(await call(new Error('synthetic'))).toMatchObject({ ok: false })
  })
})

describe('판정 저장 서버 액션(reviewChannelAction)', () => {
  it('세션 쿠키로 저장한 뒤 프리뷰를 다시 그리게 하고 저장한 키를 돌려준다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(saved, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(
      await reviewChannelAction(undefined, form({ status: 'approved', reasonCode: 'TOPIC_FIT' })),
    ).toEqual({ ok: true, message: '저장했습니다.', retiredKey: requestKey })
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ authorization: `Bearer ${token}` })
    expect(next.revalidatePath).toHaveBeenCalledWith('/admin/discovery')
  })

  it('세션 쿠키가 없거나 API가 401이면 로그인으로 보낸다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })),
    )
    await expect(
      reviewChannelAction(undefined, form({ status: 'approved', reasonCode: 'TOPIC_FIT' })),
    ).rejects.toThrow('redirect:/admin/login')
    next.token = undefined
    await expect(reviewChannelAction(undefined, form({ status: 'approved' }))).rejects.toThrow(
      'redirect:/admin/login',
    )
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('잘못된 입력은 API를 부르지 않고, 409는 새 키가 필요하다고 알린다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 409 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await reviewChannelAction(undefined, form({ status: 'approved' }))).toMatchObject({
      ok: false,
    })
    expect(fetchMock).not.toHaveBeenCalled()

    expect(
      await reviewChannelAction(undefined, form({ status: 'on_hold', reasonText: '메모' })),
    ).toEqual({
      ok: false,
      message: '이미 다른 판정에 쓰인 요청입니다. 다시 저장하세요.',
      retiredKey: requestKey,
    })
    // 409 뒤 자동 재시도하지 않는다(API 호출은 그 1번뿐)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(next.revalidatePath).not.toHaveBeenCalled()
  })

  it('판정 저장은 1차·2차 판정 화면을 모두 다시 그리게 한다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(Response.json(saved, { status: 201 })),
    )
    await reviewChannelAction(undefined, form({ status: 'approved', reasonCode: 'TOPIC_FIT' }))
    expect(next.revalidatePath.mock.calls.map(([path]) => path)).toEqual([
      '/admin/discovery',
      '/admin/review',
    ])
  })

  it('연결 실패·400·404처럼 키를 폐기하지 않는 실패는 retiredKey가 없다(같은 키로 재시도)', async () => {
    for (const fetchMock of [
      vi.fn<typeof fetch>().mockRejectedValue(new Error('synthetic')),
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 400 })),
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 404 })),
    ]) {
      vi.stubGlobal('fetch', fetchMock)
      const result = await reviewChannelAction(
        undefined,
        form({ status: 'approved', reasonCode: 'TOPIC_FIT' }),
      )
      expect(result).toMatchObject({ ok: false })
      expect(result).not.toHaveProperty('retiredKey')
    }
  })
})

describe('다음 제출 키(nextRequestKey)', () => {
  const keys = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
  const factory = () => {
    const createKey = vi.fn(() => keys[createKey.mock.calls.length - 1])
    return createKey
  }

  it('처음에는 새 키를 만들고, 응답이 없으면 그대로 둔다', () => {
    const createKey = factory()
    const first = nextRequestKey(null, undefined, createKey)
    expect(first).toBe(keys[0])
    expect(nextRequestKey(first, undefined, createKey)).toBe(first)
    expect(createKey).toHaveBeenCalledOnce()
  })

  it('같은 409 응답으로 새 키를 한 번 만든 뒤 같은 상태로 다시 불러도 다시 바꾸지 않는다', () => {
    const createKey = factory()
    const conflict: ReviewFormState = { ok: false, message: '충돌', retiredKey: requestKey }
    const renewed = nextRequestKey(requestKey, conflict, createKey)
    expect(renewed).toBe(keys[0])
    for (let i = 0; i < 5; i += 1)
      expect(nextRequestKey(renewed, conflict, createKey)).toBe(renewed)
    expect(createKey).toHaveBeenCalledOnce()
  })

  it('성공하면 새 키(의도적인 다음 저장용), 결과를 모르는 실패는 같은 키를 유지한다', () => {
    const createKey = factory()
    const saved: ReviewFormState = { ok: true, message: '저장', retiredKey: requestKey }
    const after = nextRequestKey(requestKey, saved, createKey)
    expect(after).toBe(keys[0])
    expect(nextRequestKey(after, saved, createKey)).toBe(after)

    const unknown: ReviewFormState = { ok: false, message: '연결 실패' }
    expect(nextRequestKey(after, unknown, createKey)).toBe(after)
    // 다른(이전) 키를 폐기한 응답은 현재 키에 영향이 없다
    expect(
      nextRequestKey(after, { ok: false, message: '충돌', retiredKey: requestKey }, createKey),
    ).toBe(after)
    expect(createKey).toHaveBeenCalledOnce()
  })
})

describe('채널 카드의 관리자 판정 표시', () => {
  const channel = (
    humanReview: DiscoveryPreviewChannel['humanReview'],
  ): DiscoveryPreviewChannel => ({
    channelId,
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
  })
  const render = (review: DiscoveryPreviewChannel['humanReview'], withForm = true) =>
    renderToStaticMarkup(
      createElement(ChannelCard, {
        channel: channel(review),
        reviewAction: withForm ? async () => undefined : undefined,
      }),
    )

  it('1차 거절 카드에는 판정 폼이 없고(보기만) 이력·원본 링크는 남으며, 통과·보류 카드에는 폼이 있다', () => {
    const card = (decision: DiscoveryPreviewChannel['decision']) =>
      renderToStaticMarkup(
        createElement(ChannelCard, {
          channel: { ...channel(saved), decision, humanReviewCount: 2 },
          reviewAction: async () => undefined,
          historyAction: async () => ({ ok: true as const, items: [] }),
        }),
      )
    const reject = card('reject')
    expect(reject).not.toContain('<form')
    expect(reject).not.toContain('name="status"')
    expect(reject).toContain('판정 이력 (2건)')
    expect(reject).toContain('관리자 판정: <strong>승인</strong>')
    expect(reject).toContain(`href="/admin/discovery/raw/${channelId}"`)
    for (const decision of ['pass', 'review'] as const) {
      const html = card(decision)
      expect(html).toContain('<form')
      expect(html).toContain('판정 이력 (2건)')
    }
  })

  it('판정 이력 영역은 이력이 있을 때만 "판정 이력 (N건)"으로 접혀 보이고, 0건이면 숨긴다', () => {
    const historyAction = async () => ({ ok: true as const, items: [] })
    const withCount = (count: number) =>
      renderToStaticMarkup(
        createElement(ChannelCard, {
          channel: { ...channel(count > 0 ? saved : null), humanReviewCount: count },
          historyAction,
        }),
      )
    const html = withCount(3)
    expect(html).toContain('판정 이력 (3건)')
    expect(html).toMatch(/<details(?![^>]*open)/)
    expect(withCount(0)).not.toContain('판정 이력')
  })

  it('기록이 없으면 미검토, 있으면 최신 상태·사전 사유·직접 작성 사유·작성자를 보여주고 자동 판정 사유도 그대로 둔다', () => {
    expect(render(null)).toContain('관리자 판정: 미검토')
    const html = render({
      ...saved,
      status: 'rejected',
      reasonCode: 'TOPIC_MISMATCH',
      reasonText: '합성 메모',
    })
    expect(html).toContain('<strong>거절</strong>')
    expect(html).toContain('주제 불일치 / 합성 메모')
    expect(html).toContain('synthetic-admin')
    expect(html).toContain('LOW_VIDEO_COUNT')
  })

  it('판정 폼은 세 상태와 상태에 맞는 사전 사유·직접 작성 칸을 주고, 관리자 식별자 입력은 없다', () => {
    const html = render(null)
    for (const value of ['approved', 'on_hold', 'rejected']) {
      expect(html).toMatch(new RegExp(`<input[^>]*name="status"[^>]*value="${value}"`))
    }
    const reasonCode = html.match(/<input[^>]*name="reasonCode"[^>]*>/)?.[0] ?? ''
    expect(reasonCode).toContain('value="TOPIC_FIT"')
    expect(reasonCode).toContain('checked')
    expect(html).toContain('name="reasonText"')
    expect(html).toContain(`name="channelId" value="${channelId}"`)
    expect(html).not.toMatch(/reviewedBy|adminId/)
    // 키는 브라우저에서 만들 때까지 저장 버튼을 막는다(서버 렌더 값 불일치 방지)
    expect(html).toMatch(/<button[^>]*disabled/)
    expect(render(null, false)).not.toContain('<form')
  })
})

describe('판정 이력 조회(fetchReviewHistory·loadReviewHistoryAction)', () => {
  const history = { channelId, items: [saved] }
  const call = (status: number | Error) =>
    fetchReviewHistory(channelId, {
      token,
      baseUrl: BASE_URL,
      fetchImpl: vi.fn<typeof fetch>(async () => {
        if (status instanceof Error) throw status
        return status === 200 ? Response.json(history) : new Response('{}', { status })
      }),
    })

  it('관리자 세션 헤더·no-store로 이력 경로를 조회하고 본문을 돌려준다', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(history))
    expect(await fetchReviewHistory(channelId, { token, baseUrl: BASE_URL, fetchImpl })).toEqual({
      ok: true,
      data: history,
    })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(String(url)).toBe(`${BASE_URL}/admin/discovery/channels/${channelId}/reviews`)
    expect(init).toEqual({ headers: { authorization: `Bearer ${token}` }, cache: 'no-store' })
  })

  it('토큰이 없으면 요청하지 않고, 401·400·404·500·연결 실패를 구분한다', async () => {
    expect(await fetchReviewHistory(channelId, { baseUrl: BASE_URL })).toMatchObject({
      unauthorized: true,
    })
    expect(await call(401)).toMatchObject({ ok: false, unauthorized: true })
    expect(await call(404)).toEqual({ ok: false, message: '발굴 후보 채널을 찾을 수 없습니다.' })
    expect(await call(400)).toEqual({ ok: false, message: '발굴 후보 채널을 찾을 수 없습니다.' })
    expect(await call(500)).toEqual({
      ok: false,
      message: 'API가 오류 상태코드(500)를 반환했습니다.',
    })
    expect(await call(new Error('synthetic'))).toEqual({
      ok: false,
      message: 'API에 연결할 수 없습니다.',
    })
  })

  it('서버 액션은 쿠키 세션으로 조회해 이력 행만 돌려주고(토큰 미포함), 세션이 없거나 401이면 로그인으로 보낸다', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(history))
    vi.stubGlobal('fetch', fetchMock)
    const result = await loadReviewHistoryAction(channelId)
    expect(result).toEqual({ ok: true, items: [saved] })
    expect(JSON.stringify(result)).not.toContain(token)
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ authorization: `Bearer ${token}` })

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 404 })),
    )
    expect(await loadReviewHistoryAction(channelId)).toEqual({
      ok: false,
      message: '발굴 후보 채널을 찾을 수 없습니다.',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })),
    )
    await expect(loadReviewHistoryAction(channelId)).rejects.toThrow('redirect:/admin/login')
    next.token = undefined
    await expect(loadReviewHistoryAction(channelId)).rejects.toThrow('redirect:/admin/login')
  })
})
