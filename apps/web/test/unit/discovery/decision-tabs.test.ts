import type { DiscoveryPreviewChannel } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  DECISION_TABS,
  filterChannelsByDecision,
  formatDecisionTabLabel,
  parseDecision,
  toDecisionHref,
} from '../../../src/features/discovery/components/decision-tabs'

describe('판정 탭(decision-tabs)', () => {
  it.each([
    ['review', 'review'],
    ['reject', 'reject'],
    [undefined, 'pass'],
    ['REVIEW', 'pass'],
    [['review', 'reject'], 'pass'],
  ])('decision 파라미터 %j는 %s로 해석한다(없거나 잘못된 값은 pass)', (value, expected) => {
    expect(parseDecision(value)).toBe(expected)
  })

  it('해당 판정의 채널만 API 순서대로 고르고, 없으면 빈 배열이다', () => {
    const channels = [
      createChannel('UCp1', 'pass'),
      createChannel('UCr1', 'reject'),
      createChannel('UCp2', 'pass'),
      createChannel('UCv1', 'review'),
    ]

    expect(filterChannelsByDecision(channels, 'pass').map((item) => item.channelId)).toEqual([
      'UCp1',
      'UCp2',
    ])
    expect(filterChannelsByDecision([createChannel('UCp1', 'pass')], 'reject')).toEqual([])
  })

  it('탭은 통과·보류·거절 순서이고 라벨에 summary 건수, 링크는 ?decision=', () => {
    const summary = { total: 6, pass: 3, review: 2, reject: 1 }

    expect(DECISION_TABS.map((tab) => formatDecisionTabLabel(tab, summary))).toEqual([
      '통과 3',
      '보류 2',
      '거절 1',
    ])
    expect(DECISION_TABS.map((tab) => toDecisionHref(tab.decision))).toEqual([
      '?decision=pass',
      '?decision=review',
      '?decision=reject',
    ])
  })
})

/** 필터에 필요한 필드만 채운 합성 채널 */
function createChannel(
  channelId: string,
  decision: DiscoveryPreviewChannel['decision'],
): DiscoveryPreviewChannel {
  return { channelId, decision } as DiscoveryPreviewChannel
}
