import type { DiscoveryPreviewChannel } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  channelsForDecision,
  DECISION_TABS,
  decisionHref,
  decisionTabLabel,
  parseDecision,
} from '../../../src/features/discovery/components/decision-tabs'

// 필터에 필요한 필드만 채운 합성 채널
const channel = (channelId: string, decision: DiscoveryPreviewChannel['decision']) =>
  ({ channelId, decision }) as DiscoveryPreviewChannel

describe('판정 탭(decision-tabs)', () => {
  it('decision 파라미터를 해석하고, 없거나 잘못된 값은 pass로 본다', () => {
    expect(parseDecision('pass')).toBe('pass')
    expect(parseDecision('review')).toBe('review')
    expect(parseDecision('reject')).toBe('reject')
    expect(parseDecision(undefined)).toBe('pass')
    expect(parseDecision('REVIEW')).toBe('pass')
    expect(parseDecision('unknown')).toBe('pass')
    expect(parseDecision(['review', 'reject'])).toBe('pass')
  })

  it('탭별로 해당 판정의 채널만 API 순서대로 고른다(없으면 빈 배열)', () => {
    const channels = [
      channel('UCp1', 'pass'),
      channel('UCr1', 'reject'),
      channel('UCp2', 'pass'),
      channel('UCv1', 'review'),
    ]

    expect(channelsForDecision(channels, 'pass').map((c) => c.channelId)).toEqual(['UCp1', 'UCp2'])
    expect(channelsForDecision(channels, 'review').map((c) => c.channelId)).toEqual(['UCv1'])
    expect(channelsForDecision(channels, 'reject').map((c) => c.channelId)).toEqual(['UCr1'])
    expect(channelsForDecision([channel('UCp1', 'pass')], 'reject')).toEqual([])
  })

  it('탭은 통과·보류·거절 순서이고 라벨에 summary 건수, 링크는 ?decision=', () => {
    const summary = { total: 6, pass: 3, review: 2, reject: 1 }

    expect(DECISION_TABS.map((tab) => decisionTabLabel(tab, summary))).toEqual([
      '통과 3',
      '보류 2',
      '거절 1',
    ])
    expect(DECISION_TABS.map((tab) => decisionHref(tab.decision))).toEqual([
      '?decision=pass',
      '?decision=review',
      '?decision=reject',
    ])
  })
})
