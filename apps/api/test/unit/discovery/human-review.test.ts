// 관리자 판정 규칙(src/modules/discovery/domain/human-review.ts): 사유 정규화와 재전송 비교.
import { describe, expect, it } from 'vitest'
import {
  type HumanReviewInput,
  isSameHumanReview,
  type NormalizedHumanReview,
  normalizeHumanReview,
} from '../../../src/modules/discovery/domain/human-review.js'

describe('판정 정규화(normalizeHumanReview)', () => {
  it.each<[string, HumanReviewInput, NormalizedHumanReview]>([
    [
      '선택 사유만',
      { status: 'approved', reasonCode: 'TOPIC_FIT' },
      { status: 'approved', reasonCode: 'TOPIC_FIT', reasonText: null },
    ],
    [
      '직접 작성만(앞뒤 공백 제거)',
      { status: 'on_hold', reasonText: '  합성 메모  ' },
      { status: 'on_hold', reasonCode: null, reasonText: '합성 메모' },
    ],
    [
      '둘 다',
      { status: 'rejected', reasonCode: 'TOPIC_MISMATCH', reasonText: '합성 사유' },
      { status: 'rejected', reasonCode: 'TOPIC_MISMATCH', reasonText: '합성 사유' },
    ],
    [
      '심사 초기화의 사전 사유',
      { status: 'reset', reasonCode: 'NEEDS_RE_REVIEW' },
      { status: 'reset', reasonCode: 'NEEDS_RE_REVIEW', reasonText: null },
    ],
  ])('%s는 정규화된 판정이다', (_name, input, expected) => {
    expect(normalizeHumanReview(input)).toEqual({ ok: true, value: expected })
  })

  it.each<[string, HumanReviewInput, string]>([
    [
      '공백만 있는 사유',
      { status: 'approved', reasonText: '   ' },
      '사유를 공백만으로 작성할 수 없습니다.',
    ],
    ['사유 누락', { status: 'approved' }, '사유를 선택하거나 직접 작성해 주세요.'],
    [
      '사유 둘 다 null',
      { status: 'on_hold', reasonCode: null, reasonText: null },
      '사유를 선택하거나 직접 작성해 주세요.',
    ],
    [
      '상태와 맞지 않는 사유',
      { status: 'approved', reasonCode: 'TOPIC_MISMATCH' },
      '판정에 맞지 않는 사유입니다.',
    ],
    [
      '심사 초기화에 판정 결과의 사유',
      { status: 'reset', reasonCode: 'TOPIC_FIT' },
      '판정에 맞지 않는 사유입니다.',
    ],
    ['심사 초기화의 사유 누락', { status: 'reset' }, '사유를 선택하거나 직접 작성해 주세요.'],
  ])('%s는 거절한다', (_name, input, message) => {
    expect(normalizeHumanReview(input)).toEqual({ ok: false, message })
  })
})

describe('재전송 비교(isSameHumanReview)', () => {
  const base: NormalizedHumanReview = { status: 'on_hold', reasonCode: null, reasonText: '메모' }

  it('세 필드가 모두 같으면 같은 판정이다', () => {
    expect(isSameHumanReview(base, { ...base })).toBe(true)
  })

  it.each<[string, Partial<NormalizedHumanReview>]>([
    ['상태', { status: 'rejected' }],
    ['사유 코드', { reasonCode: 'NEEDS_MORE_CHECK' }],
    ['직접 작성 사유', { reasonText: '다른 메모' }],
  ])('%s가 다르면 다른 판정이다', (_name, change) => {
    expect(isSameHumanReview(base, { ...base, ...change })).toBe(false)
  })
})
