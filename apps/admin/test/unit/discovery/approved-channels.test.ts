import type {
  ApprovedChannel,
  ChannelCollectionFailureCode,
  ChannelCollectionStatus,
  ChannelProfile,
  HumanReviewResult,
} from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchApprovedChannelList } from '../../../src/features/discovery/api/approved-channels'
import { reviewChannelAction } from '../../../src/features/discovery/api/review-actions'
import { ApprovedChannelList } from '../../../src/features/discovery/components/ApprovedChannelList'
import { APPROVAL_REVOKE_OPTIONS } from '../../../src/features/discovery/model/approval-revoke'
import { findApprovedChannelsNavCurrent } from '../../../src/features/discovery/model/approved-channels-nav'
import {
  COLLECTION_FAILURE_LABELS,
  formatCollectionStatus,
} from '../../../src/features/discovery/model/channel-collection'
import { compareChannelProfiles } from '../../../src/features/discovery/model/channel-profile'
import {
  REVIEW_STATUS_REASON,
  readReviewForm,
} from '../../../src/features/discovery/model/human-review'
import { formatDateTime } from '../../../src/lib/format-date-time'

const BASE_URL = 'http://api.test'
const TOKEN = 'synthetic-session-token-0001'
const CHANNEL_ID = `UC${'q'.repeat(22)}`
const REQUEST_KEY = '11111111-1111-4111-8111-111111111111'
const AT = '2026-12-15T00:05:00.000Z'
/** 마크업의 input 태그(속성 순서 무관하게 이름으로 고른다) */
const INPUT_TAG_PATTERN = /<input[^>]*>/g
const BUTTON_TAG_PATTERN = /<button[^>]*>/g
const VALUE_ATTRIBUTE_PATTERN = /value="([^"]*)"/
const PROFILE: ChannelProfile = {
  title: '합성 채널',
  customUrl: '@synthetic',
  thumbnailUrl: null,
  subscriberCount: 12000,
  hiddenSubscriberCount: false,
  videoCount: 40,
  viewCount: 1234567,
  country: 'KR',
  description: '합성 설명 연락처',
  lastFetchedAt: '2026-12-14T00:00:00.000Z',
}

// 실제 서버 액션을 실행하기 위한 Next 경계만 가짜로 둔다
const next = vi.hoisted(() => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`)
  }),
  revalidatePath: vi.fn(),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'aitube_admin_session' ? { value: 'synthetic-session-token-0001' } : undefined,
  }),
}))
vi.mock('next/navigation', () => ({ redirect: next.redirect }))
vi.mock('next/cache', () => ({ revalidatePath: next.revalidatePath }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  next.revalidatePath.mockReset()
})

describe('승인 당시·현재 채널 정보 비교(compareChannelProfiles)', () => {
  it('같은 값은 변경 없음, 달라진 값만 변경으로 표시하고 숫자는 천 단위로 쓴다', () => {
    const rows = compareChannelProfiles(PROFILE, {
      ...PROFILE,
      title: '새 이름',
      videoCount: 41,
      country: null,
    })
    expect(rows).toEqual([
      { label: '채널명', snapshot: '합성 채널', current: '새 이름', isChanged: true },
      { label: '핸들', snapshot: '@synthetic', current: '@synthetic', isChanged: false },
      { label: '구독자', snapshot: '12,000', current: '12,000', isChanged: false },
      { label: '영상 수', snapshot: '40', current: '41', isChanged: true },
      { label: '총 조회수', snapshot: '1,234,567', current: '1,234,567', isChanged: false },
      { label: '국가', snapshot: 'KR', current: '정보 없음', isChanged: true },
    ])
  })

  it('구독자 수 비공개는 수와 관계없이 "비공개"이고, 공개로 바뀌면 변경이다', () => {
    const [, , subscribers] = compareChannelProfiles(
      { ...PROFILE, hiddenSubscriberCount: true },
      PROFILE,
    )
    expect(subscribers).toEqual({
      label: '구독자',
      snapshot: '비공개',
      current: '12,000',
      isChanged: true,
    })
  })

  it('사본이 없으면(사본 저장 전 승인) 승인 당시 값은 null이고 변경으로 보지 않는다', () => {
    const rows = compareChannelProfiles(null, { ...PROFILE, customUrl: null, viewCount: null })
    expect(rows.every((row) => row.snapshot === null && !row.isChanged)).toBe(true)
    expect(rows.map((row) => row.current)).toEqual([
      '합성 채널',
      '정보 없음',
      '12,000',
      '40',
      '정보 없음',
      'KR',
    ])
  })
})

describe('수집 상태 표시(formatCollectionStatus)', () => {
  const at = formatDateTime(AT)

  it.each<[string, Partial<ChannelCollectionStatus>, string]>([
    ['예약 대기', { state: 'scheduled' }, `예약 대기 · ${at} 실행 예정`],
    ['수집 중', { state: 'running', retryCount: 1 }, `수집 중 · ${at} 시작 · 재시도 1회`],
    ['완료', { state: 'collected', videoCount: 12 }, `완료 · 12편 · ${at} · 재시도 0회`],
    [
      '실패',
      { state: 'failed', failureCode: 'quota_exceeded', retryCount: 3 },
      `실패 · YouTube API 할당량 초과 · ${at} · 재시도 3회`,
    ],
    ['건너뜀', { state: 'skipped' }, `건너뜀 · ${at}`],
    [
      '수동 수집',
      { state: 'collected', videoCount: 0, reason: 'manual' },
      `완료 · 0편 · ${at} · 재시도 0회 · 수동 수집`,
    ],
    [
      '정기 수집',
      { state: 'collected', videoCount: 3, reason: 'scheduled' },
      `완료 · 3편 · ${at} · 재시도 0회 · 정기 수집`,
    ],
  ])('%s', (_label, fields, expected) => {
    expect(formatCollectionStatus(createCollection(fields))).toBe(expected)
  })

  it('수집 기록이 없으면 그렇게 표시한다', () => {
    expect(formatCollectionStatus(null)).toBe('수집 기록 없음')
  })

  it.each(Object.entries(COLLECTION_FAILURE_LABELS) as [ChannelCollectionFailureCode, string][])(
    '실패 코드 %s는 한국어 사유 "%s"로 보인다',
    (failureCode, label) => {
      expect(formatCollectionStatus(createCollection({ state: 'failed', failureCode }))).toContain(
        `실패 · ${label} · `,
      )
      expect(label).not.toContain('_')
    },
  )
})

describe('승인 취소 요청 본문', () => {
  it.each([
    ['rejected', 'TOPIC_MISMATCH'],
    ['on_hold', 'NEEDS_MORE_CHECK'],
    ['reset', 'NEEDS_RE_REVIEW'],
  ])('%s는 상태별 사전 사유 %s를 담아 판정 저장 요청을 만든다', (status, reasonCode) => {
    expect(APPROVAL_REVOKE_OPTIONS.map((option) => option.status)).toContain(status)
    expect(readReviewForm(createForm({ status, reasonCode }))).toEqual({
      ok: true,
      channelId: CHANNEL_ID,
      review: { requestKey: REQUEST_KEY, status, reasonCode },
    })
  })

  it('직접 작성 사유만으로도 승인을 취소할 수 있다', () => {
    expect(readReviewForm(createForm({ status: 'reset', reasonText: '다시 보기' }))).toEqual({
      ok: true,
      channelId: CHANNEL_ID,
      review: { requestKey: REQUEST_KEY, status: 'reset', reasonText: '다시 보기' },
    })
  })

  it('심사 초기화는 기존 판정 API로 보내고 승인 채널 화면을 다시 그리게 한다', async () => {
    const saved: HumanReviewResult = {
      channelId: CHANNEL_ID,
      requestKey: REQUEST_KEY,
      status: 'reset',
      reasonCode: 'NEEDS_RE_REVIEW',
      reasonText: null,
      reviewedBy: 'synthetic-admin',
      reviewedAt: AT,
    }
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(saved, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(
      await reviewChannelAction(
        undefined,
        createForm({ status: 'reset', reasonCode: REVIEW_STATUS_REASON.reset }),
      ),
    ).toEqual({ ok: true, message: '저장했습니다.', retiredKey: REQUEST_KEY })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain(`/admin/discovery/channels/${CHANNEL_ID}/review`)
    expect(JSON.parse(String(init?.body))).toEqual({
      requestKey: REQUEST_KEY,
      status: 'reset',
      reasonCode: 'NEEDS_RE_REVIEW',
    })
    expect(next.revalidatePath).toHaveBeenCalledWith('/admin/channels')
  })
})

describe('승인 채널 목록 조회(fetchApprovedChannelList)', () => {
  it('승인 채널 경로를 조회해 본문을 그대로 돌려준다', async () => {
    vi.stubEnv('API_BASE_URL', BASE_URL)
    const body = { items: [createChannel()] }
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body))
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchApprovedChannelList(TOKEN)).toEqual({ ok: true, body })
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE_URL}/admin/discovery/channels/approved`)
  })
})

describe('사이드바 "승인 채널" 현재 위치(findApprovedChannelsNavCurrent)', () => {
  it('승인 채널 화면에서만 page다', () => {
    expect(findApprovedChannelsNavCurrent('/admin/channels')).toBe('page')
    expect(findApprovedChannelsNavCurrent('/admin/review')).toBeUndefined()
  })
})

describe('승인 채널 화면 표시', () => {
  it('승인 채널이 없으면 빈 상태 문구, 조회 실패는 원인별 오류 제목을 보여 준다', () => {
    expect(renderList({ ok: true, body: { items: [] } })).toContain('승인된 채널이 없습니다.')
    const failed = renderList({ ok: false, failure: 'unreachable', message: '연결 안 됨' })
    expect(failed).toContain('role="alert"')
    expect(failed).toContain('API에 연결할 수 없습니다')
  })

  it('달라진 현재 값만 강조하고, 사본이 없으면 "승인 당시 기록 없음"을 보여 준다', () => {
    const html = renderList({
      ok: true,
      body: { items: [createChannel({ current: { ...PROFILE, videoCount: 41 } })] },
    })
    expect(html).toContain('<mark')
    expect(html).toContain('41 (변경)')
    expect(html).not.toContain('승인 당시 기록 없음')
    // 채널 설명은 제3자 연락처가 섞일 수 있어 보여 주지 않는다
    expect(html).not.toContain(PROFILE.description)

    const withoutSnapshot = renderList({
      ok: true,
      body: { items: [createChannel({ snapshot: null })] },
    })
    expect(withoutSnapshot).toContain('승인 당시 기록 없음')
    expect(withoutSnapshot).not.toContain('<mark')
  })

  it('수집 상태와 진행 집계(수집·전사 완료·요약 완료·실패·취소)를 보여 준다', () => {
    const html = renderList({ ok: true, body: { items: [createChannel()] } })
    expect(html).toContain(`수집: 완료 · 30편 · ${formatDateTime(AT)} · 재시도 0회`)
    for (const [label, count] of [
      ['수집', 30],
      ['전사 완료', 20],
      ['요약 완료', 10],
      ['실패', 1],
      ['취소', 2],
    ]) {
      expect(html).toContain(`>${label}</dt><dd>${count}</dd>`)
    }
  })

  it('승인 취소 폼은 거절·보류·심사 초기화 셋을 주고 거절·주제 불일치가 기본이며, 저장 전에 확인 단계를 거친다', () => {
    const html = renderList({ ok: true, body: { items: [createChannel()] } })
    const statusInputs = findTags(html, INPUT_TAG_PATTERN, 'name="status"')
    expect(statusInputs.map(readValue)).toEqual(['rejected', 'on_hold', 'reset'])
    expect(statusInputs[0]).toContain('checked')
    for (const label of ['거절로 변경', '보류로 변경', '2차 심사 이전으로']) {
      expect(html).toContain(label)
    }
    const [reasonCode] = findTags(html, INPUT_TAG_PATTERN, 'name="reasonCode"')
    expect(reasonCode).toContain('value="TOPIC_MISMATCH"')
    expect(html).toContain('name="reasonText"')
    // 첫 버튼은 제출하지 않고 확인 단계를 연다(확인 문구는 누른 뒤에만 보인다)
    const buttons = html.match(BUTTON_TAG_PATTERN) ?? []
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toContain('type="button"')
    expect(html).not.toContain('대기 중인 전사·요약 작업은 취소')
  })
})

function createCollection(fields: Partial<ChannelCollectionStatus>): ChannelCollectionStatus {
  return {
    state: 'collected',
    reason: 'approval_schedule',
    at: AT,
    retryCount: 0,
    failureCode: null,
    videoCount: null,
    ...fields,
  }
}

function createChannel(fields: Partial<ApprovedChannel> = {}): ApprovedChannel {
  return {
    channelId: CHANNEL_ID,
    approvedAt: AT,
    approvedBy: 'synthetic-admin',
    snapshot: PROFILE,
    current: PROFILE,
    collection: createCollection({ state: 'collected', videoCount: 30 }),
    progress: {
      collectedCount: 30,
      transcribedCount: 20,
      summarizedCount: 10,
      failedCount: 1,
      cancelledCount: 2,
    },
    ...fields,
  }
}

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

function renderList(result: Parameters<typeof ApprovedChannelList>[0]['result']): string {
  return renderToStaticMarkup(
    createElement(ApprovedChannelList, { result, reviewAction: async () => undefined }),
  )
}

function findTags(html: string, pattern: RegExp, attribute: string): string[] {
  return [...html.matchAll(pattern)]
    .map((match) => match[0])
    .filter((tag) => tag.includes(attribute))
}

function readValue(tag: string): string {
  return tag.match(VALUE_ATTRIBUTE_PATTERN)?.[1] ?? ''
}
