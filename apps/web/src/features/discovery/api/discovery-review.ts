import type {
  HumanReview,
  HumanReviewHistoryResponse,
  HumanReviewReason,
  HumanReviewRequest,
  HumanReviewResult,
  HumanReviewStatus,
} from '@aitube/contracts'

/** 관리자 판정 표시 이름 */
export const REVIEW_STATUS_LABELS: Record<HumanReviewStatus, string> = {
  approved: '승인',
  on_hold: '보류',
  rejected: '거절',
}

/** 상태별 사전 정의 사유(API domain/human-review.ts와 같은 짝. 계약은 타입만 공유한다) */
export const REVIEW_STATUS_REASON: Record<HumanReviewStatus, HumanReviewReason> = {
  approved: 'TOPIC_FIT',
  on_hold: 'NEEDS_MORE_CHECK',
  rejected: 'TOPIC_MISMATCH',
}

export const REVIEW_REASON_LABELS: Record<HumanReviewReason, string> = {
  TOPIC_FIT: '주제 적합',
  NEEDS_MORE_CHECK: '추가 확인 필요',
  TOPIC_MISMATCH: '주제 불일치',
}

/**
 * 판정 폼 상태. retiredKey = 이 응답으로 더 쓰면 안 되게 된 requestKey(성공: 저장됨, 409: 다른 입력에 쓰임).
 * 결과를 모르는 실패(연결 오류 등)는 retiredKey가 없어 같은 키로 다시 저장한다.
 */
export type ReviewFormState =
  | { ok: true; message: string; retiredKey: string }
  | { ok: false; message: string; retiredKey?: string }
  | undefined

/**
 * 폼이 다음 제출에 쓸 requestKey. 키가 없거나 현재 키가 이 응답으로 폐기됐을 때만 새 키를 만든다.
 * 새 키는 응답의 retiredKey와 다르므로 같은 상태로 다시 불러도 그대로 돌려준다(반복 발급 없음).
 */
export function nextRequestKey(
  current: string | null,
  state: ReviewFormState,
  createKey: () => string,
): string {
  if (current === null || state?.retiredKey === current) return createKey()
  return current
}

export type SaveChannelReviewResult =
  | { ok: true; data: HumanReviewResult }
  /** renewKey: 같은 키를 다른 입력에 쓴 409(새 키로 다시 저장) */
  | { ok: false; message: string; unauthorized?: true; renewKey?: true }

const isStatus = (value: unknown): value is HumanReviewStatus =>
  typeof value === 'string' && Object.hasOwn(REVIEW_STATUS_LABELS, value)

/**
 * 폼 값 → 저장 요청. 사유 코드·직접 작성 사유는 비어 있으면 보내지 않는다(조합 검증은 API가 최종 판단).
 * 관리자 식별자는 폼에 두지 않는다(API가 세션에서 정한다).
 */
export function readReviewForm(
  formData: FormData,
): { ok: true; channelId: string; review: HumanReviewRequest } | { ok: false; message: string } {
  const channelId = formData.get('channelId')
  const requestKey = formData.get('requestKey')
  const status = formData.get('status')
  const reasonCode = formData.get('reasonCode')
  const reasonText = formData.get('reasonText')
  if (
    typeof channelId !== 'string' ||
    !channelId ||
    typeof requestKey !== 'string' ||
    !requestKey
  ) {
    return { ok: false, message: '화면을 새로고침한 뒤 다시 저장하세요.' }
  }
  if (!isStatus(status)) return { ok: false, message: '판정을 선택하세요.' }
  const code = reasonCode === REVIEW_STATUS_REASON[status] ? reasonCode : null
  const text = typeof reasonText === 'string' && reasonText.trim() ? reasonText : null
  if (code === null && text === null) {
    return { ok: false, message: '사유를 선택하거나 직접 작성하세요.' }
  }
  return {
    ok: true,
    channelId,
    review: {
      requestKey,
      status,
      ...(code === null ? {} : { reasonCode: code }),
      ...(text === null ? {} : { reasonText: text }),
    },
  }
}

/** 이력 펼침 결과(클라이언트로 돌려줄 값. 토큰은 싣지 않는다) */
export type ReviewHistoryState = { ok: true; items: HumanReview[] } | { ok: false; message: string }

export type FetchReviewHistoryResult =
  | { ok: true; data: HumanReviewHistoryResponse }
  | { ok: false; message: string; unauthorized?: true }

interface SaveChannelReviewOptions {
  token?: string
  baseUrl?: string
  fetchImpl?: typeof fetch
}

const UNAUTHORIZED = {
  ok: false,
  message: '관리자 로그인이 필요합니다.',
  unauthorized: true,
} as const

/** 서버 측에서 API의 POST /admin/discovery/channels/:channelId/review를 관리자 세션으로 호출한다. 예외를 던지지 않는다 */
export async function saveChannelReview(
  channelId: string,
  review: HumanReviewRequest,
  options: SaveChannelReviewOptions = {},
): Promise<SaveChannelReviewResult> {
  if (!options.token) return UNAUTHORIZED
  const baseUrl = options.baseUrl ?? (process.env.API_BASE_URL?.trim() || 'http://127.0.0.1:3001')
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(
      new URL(`/admin/discovery/channels/${encodeURIComponent(channelId)}/review`, baseUrl),
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(review),
        cache: 'no-store',
      },
    )
    if (response.status === 401) return UNAUTHORIZED
    if (response.status === 400)
      return { ok: false, message: '판정 또는 사유가 올바르지 않습니다.' }
    if (response.status === 404) return { ok: false, message: '발굴 후보 채널을 찾을 수 없습니다.' }
    if (response.status === 409) {
      return {
        ok: false,
        message: '이미 다른 판정에 쓰인 요청입니다. 다시 저장하세요.',
        renewKey: true,
      }
    }
    if (!response.ok) {
      return { ok: false, message: `API가 오류 상태코드(${response.status})를 반환했습니다.` }
    }
    return { ok: true, data: (await response.json()) as HumanReviewResult }
  } catch {
    return {
      ok: false,
      message: 'API에 연결할 수 없습니다. 같은 내용으로 다시 저장할 수 있습니다.',
    }
  }
}

/** 서버 측에서 API의 GET /admin/discovery/channels/:channelId/reviews를 관리자 세션으로 캐시 없이 조회한다. 예외를 던지지 않는다 */
export async function fetchReviewHistory(
  channelId: string,
  options: SaveChannelReviewOptions = {},
): Promise<FetchReviewHistoryResult> {
  if (!options.token) return UNAUTHORIZED
  const baseUrl = options.baseUrl ?? (process.env.API_BASE_URL?.trim() || 'http://127.0.0.1:3001')
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(
      new URL(`/admin/discovery/channels/${encodeURIComponent(channelId)}/reviews`, baseUrl),
      { headers: { authorization: `Bearer ${options.token}` }, cache: 'no-store' },
    )
    if (response.status === 401) return UNAUTHORIZED
    if (response.status === 400 || response.status === 404) {
      return { ok: false, message: '발굴 후보 채널을 찾을 수 없습니다.' }
    }
    if (!response.ok) {
      return { ok: false, message: `API가 오류 상태코드(${response.status})를 반환했습니다.` }
    }
    return { ok: true, data: (await response.json()) as HumanReviewHistoryResponse }
  } catch {
    return { ok: false, message: 'API에 연결할 수 없습니다.' }
  }
}
