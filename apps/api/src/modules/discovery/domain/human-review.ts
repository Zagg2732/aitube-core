// 관리자 판정 규칙(순수 함수): 상태별 허용 사유와 입력 정규화. 계약 타입은 import type만 가능하므로 런타임 값은 여기 둔다.
import type { HumanReviewReason, HumanReviewStatus } from '@aitube/contracts'

/** 저장·재전송 비교에 쓰는 정규화된 판정 */
export interface NormalizedHumanReview {
  status: HumanReviewStatus
  reasonCode: HumanReviewReason | null
  reasonText: string | null
}

export interface HumanReviewInput {
  status: HumanReviewStatus
  reasonCode?: HumanReviewReason | null
  reasonText?: string | null
}

export type NormalizeHumanReviewResult =
  | { ok: true; value: NormalizedHumanReview }
  | { ok: false; message: string }

/** 상태별 사전 정의 사유. 키는 모든 상태를 덮어야 한다(타입 검사) */
export const HUMAN_REVIEW_REASONS = {
  approved: ['TOPIC_FIT'],
  on_hold: ['NEEDS_MORE_CHECK'],
  rejected: ['TOPIC_MISMATCH'],
  reset: ['NEEDS_RE_REVIEW'],
} as const satisfies Record<HumanReviewStatus, readonly HumanReviewReason[]>

export const HUMAN_REVIEW_STATUSES = Object.keys(HUMAN_REVIEW_REASONS) as HumanReviewStatus[]
export const HUMAN_REVIEW_REASON_CODES: HumanReviewReason[] =
  Object.values(HUMAN_REVIEW_REASONS).flat()

/** 직접 작성 사유 최대 길이(앞뒤 공백 제거 후) */
export const REASON_TEXT_MAX_LENGTH = 1000

/**
 * 입력을 정규화한다(직접 작성 사유는 앞뒤 공백 제거). 잘못된 조합이면 오류 메시지를 돌려준다.
 * 공백만 있는 사유, 사유 누락(코드·직접 작성 모두 없음), 상태와 맞지 않는 사유 코드는 거절한다.
 */
export function normalizeHumanReview(input: HumanReviewInput): NormalizeHumanReviewResult {
  const reasonCode = input.reasonCode ?? null
  const reasonText = input.reasonText?.trim() ?? null
  if (reasonText === '') return { ok: false, message: '사유를 공백만으로 작성할 수 없습니다.' }
  if (reasonCode === null && reasonText === null) {
    return { ok: false, message: '사유를 선택하거나 직접 작성해 주세요.' }
  }
  const allowed: readonly HumanReviewReason[] = HUMAN_REVIEW_REASONS[input.status]
  if (reasonCode !== null && !allowed.includes(reasonCode)) {
    return { ok: false, message: '판정에 맞지 않는 사유입니다.' }
  }
  return { ok: true, value: { status: input.status, reasonCode, reasonText } }
}

/** 같은 정규화 판정인지(재전송 비교) */
export function isSameHumanReview(a: NormalizedHumanReview, b: NormalizedHumanReview): boolean {
  return a.status === b.status && a.reasonCode === b.reasonCode && a.reasonText === b.reasonText
}
