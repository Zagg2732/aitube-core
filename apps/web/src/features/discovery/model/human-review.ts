import type {
  HumanReview,
  HumanReviewReason,
  HumanReviewRequest,
  HumanReviewStatus,
} from '@aitube/contracts'

/**
 * 판정 폼 상태. retiredKey = 이 응답으로 더 쓰면 안 되게 된 requestKey(성공: 저장됨, 409: 다른 입력에 쓰임).
 * 결과를 모르는 실패(연결 오류 등)는 retiredKey가 없어 같은 키로 다시 저장한다.
 */
export type ReviewFormState =
  | { ok: true; message: string; retiredKey: string }
  | { ok: false; message: string; retiredKey?: string }
  | undefined

/** 이력 펼침 결과(클라이언트로 돌려줄 값. 토큰은 싣지 않는다) */
export type ReviewHistoryState = { ok: true; items: HumanReview[] } | { ok: false; message: string }

type ReadReviewFormResult =
  | { ok: true; channelId: string; review: HumanReviewRequest }
  | { ok: false; message: string }

type CreateRequestKey = () => string

/** 판정 폼 선택지 1개(저장할 상태와 라디오 표시 이름) */
export interface ReviewOption {
  status: HumanReviewStatus
  label: string
}

/** 관리자 판정 표시 이름 */
export const REVIEW_STATUS_LABELS: Record<HumanReviewStatus, string> = {
  approved: '승인',
  on_hold: '보류',
  rejected: '거절',
  reset: '심사 초기화',
}

/** 2차 판정 폼 선택지: 판정 결과 3개(심사 초기화는 승인 채널 화면의 승인 취소에서 한다) */
export const VERDICT_OPTIONS: readonly ReviewOption[] = [
  { status: 'approved', label: REVIEW_STATUS_LABELS.approved },
  { status: 'on_hold', label: REVIEW_STATUS_LABELS.on_hold },
  { status: 'rejected', label: REVIEW_STATUS_LABELS.rejected },
]

/** 상태별 사전 정의 사유(API domain/human-review.ts와 같은 짝. 계약은 타입만 공유한다) */
export const REVIEW_STATUS_REASON: Record<HumanReviewStatus, HumanReviewReason> = {
  approved: 'TOPIC_FIT',
  on_hold: 'NEEDS_MORE_CHECK',
  rejected: 'TOPIC_MISMATCH',
  reset: 'NEEDS_RE_REVIEW',
}

export const REVIEW_REASON_LABELS: Record<HumanReviewReason, string> = {
  TOPIC_FIT: '주제 적합',
  NEEDS_MORE_CHECK: '추가 확인 필요',
  TOPIC_MISMATCH: '주제 불일치',
  NEEDS_RE_REVIEW: '재심사 필요',
}

/**
 * 폼이 다음 제출에 쓸 requestKey. 키가 없거나 현재 키가 이 응답으로 폐기됐을 때만 새 키를 만든다.
 * 새 키는 응답의 retiredKey와 다르므로 같은 상태로 다시 불러도 그대로 돌려준다(반복 발급 없음).
 */
export function resolveNextRequestKey(
  current: string | null,
  state: ReviewFormState,
  createKey: CreateRequestKey,
): string {
  if (current === null || state?.retiredKey === current) return createKey()
  return current
}

/**
 * 폼 값 → 저장 요청. 사유 코드·직접 작성 사유는 비어 있으면 보내지 않는다(조합 검증은 API가 최종 판단).
 * 관리자 식별자는 폼에 두지 않는다(API가 세션에서 정한다).
 */
export function readReviewForm(formData: FormData): ReadReviewFormResult {
  const channelId = formData.get('channelId')
  const requestKey = formData.get('requestKey')
  if (
    typeof channelId !== 'string' ||
    !channelId ||
    typeof requestKey !== 'string' ||
    !requestKey
  ) {
    return { ok: false, message: '화면을 새로고침한 뒤 다시 저장하세요.' }
  }
  const status = formData.get('status')
  if (!isReviewStatus(status)) return { ok: false, message: '판정을 선택하세요.' }
  const reasonCode = formData.get('reasonCode')
  const code = reasonCode === REVIEW_STATUS_REASON[status] ? reasonCode : null
  const reasonText = formData.get('reasonText')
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

function isReviewStatus(value: unknown): value is HumanReviewStatus {
  return typeof value === 'string' && Object.hasOwn(REVIEW_STATUS_LABELS, value)
}
