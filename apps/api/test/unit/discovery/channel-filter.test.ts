import { describe, expect, it } from 'vitest'
import { evaluateChannel } from '../../../src/modules/discovery/domain/channel-filter.js'
import { type ChannelOptions, syntheticChannel } from '../../fixtures/youtube/channels.js'

const evaluate = (options: ChannelOptions = {}) => evaluateChannel(syntheticChannel(options))

describe('1차 필터 v1 — reject', () => {
  it('구독자 999명이면 SUBSCRIBER_BELOW_THRESHOLD로 reject한다', () => {
    const result = evaluate({ subscriberCount: '999' })
    expect(result.decision).toBe('reject')
    expect(result.reasons).toEqual(['SUBSCRIBER_BELOW_THRESHOLD'])
  })

  it('구독자 비공개 채널은 SUBSCRIBER_COUNT_HIDDEN으로 reject한다', () => {
    const result = evaluate({ hiddenSubscriberCount: true })
    expect(result.decision).toBe('reject')
    expect(result.reasons).toEqual(['SUBSCRIBER_COUNT_HIDDEN'])
    expect(result.subscriberCount).toBeNull()
    expect(result.signals.subscriberTier).toBe('hidden')
  })

  it('영상이 0개이면 NO_VIDEOS로 reject한다', () => {
    expect(evaluate({ videoCount: '0' }).reasons).toEqual(['NO_VIDEOS'])
  })

  it('업로드 재생목록이 없으면 NO_UPLOADS_PLAYLIST로 reject한다', () => {
    expect(evaluate({ uploads: undefined }).reasons).toEqual(['NO_UPLOADS_PLAYLIST'])
  })
})

describe('1차 필터 v1 — review', () => {
  it('영상이 9개이면 LOW_VIDEO_COUNT로 review한다', () => {
    const result = evaluate({ videoCount: '9' })
    expect(result.decision).toBe('review')
    expect(result.reasons).toEqual(['LOW_VIDEO_COUNT'])
  })

  it('AI·개발 키워드가 전혀 없으면 WEAK_AI_SIGNAL로 review한다', () => {
    const result = evaluate({ title: '합성 요리 채널', description: '집밥 레시피를 소개합니다.' })
    expect(result.decision).toBe('review')
    expect(result.reasons).toEqual(['WEAK_AI_SIGNAL'])
  })

  it('제목에 기관 키워드가 있으면 INSTITUTION_TITLE_HINT로 review한다', () => {
    const result = evaluate({ title: '합성대학교 AI 학과' })
    expect(result.decision).toBe('review')
    expect(result.reasons).toEqual(['INSTITUTION_TITLE_HINT'])
  })

  it('설명에만 "대학"이 있는 일반 크리에이터는 기관으로 보지 않는다', () => {
    const result = evaluate({
      description: '대학에서 컴퓨터공학을 전공하고 AI 서비스를 개발합니다.',
    })
    expect(result.decision).toBe('pass')
  })
})

describe('1차 필터 v1 — pass와 비감점 플래그', () => {
  it('구독자 1000명·영상 10개 경계를 넘으면 통과 사유 3개로 pass한다', () => {
    const result = evaluate({ subscriberCount: '1000', videoCount: '10' })
    expect(result.decision).toBe('pass')
    expect(result.reasons).toEqual([
      'MEETS_SUBSCRIBER_THRESHOLD',
      'HAS_UPLOADS_PLAYLIST',
      'AI_TOPIC_MATCHED',
    ])
    expect(result.signals.subscriberTier).toBe('1k_to_10k')
  })

  it('국가 정보가 없어도 감점 없이 pass하고 COUNTRY_MISSING만 기록한다', () => {
    const result = evaluate({ country: undefined })
    expect(result.decision).toBe('pass')
    expect(result.signals.flags).toContain('COUNTRY_MISSING')
  })

  it('영문 해외 채널(Claude 유형)도 pass하고 NON_KOREAN_METADATA만 기록한다', () => {
    const result = evaluate({
      title: 'Claude',
      description: 'Building with AI models and agent tools.',
      country: 'US',
      defaultLanguage: 'en',
    })
    expect(result.decision).toBe('pass')
    expect(result.signals.flags).toEqual(['NON_KOREAN_METADATA'])
  })

  it('설명이 비어도 제목에 AI 키워드가 있으면 pass하고 EMPTY_DESCRIPTION을 기록한다', () => {
    const result = evaluate({ title: 'AI 코딩 랩', description: '' })
    expect(result.decision).toBe('pass')
    expect(result.signals.flags).toContain('EMPTY_DESCRIPTION')
  })

  it('쇼츠를 언급하는 채널도 감점 없이 pass한다', () => {
    const result = evaluate({
      title: 'AI 쇼츠 하루 1분',
      description: '매일 #shorts 로 AI 툴 소개',
    })
    expect(result.decision).toBe('pass')
  })
})

describe('1차 필터 v1 — 키워드 매칭', () => {
  it('영문은 단어 단위로 찾아 GPT4o·Claude3.5·AI개발은 잡고 said·email 속 ai는 무시한다', () => {
    expect(
      evaluate({ title: 'GPT4o와 Claude3.5', description: '' }).signals.matchedKeywords,
    ).toEqual(['claude', 'gpt'])
    expect(evaluate({ title: 'AI개발', description: '' }).signals.categoryHints).toEqual([
      'ai_dev',
      'ai_trend',
    ])
    expect(evaluate({ title: 'Daily cooking', description: 'she said: email me' }).reasons).toEqual(
      ['WEAK_AI_SIGNAL'],
    )
  })
})
