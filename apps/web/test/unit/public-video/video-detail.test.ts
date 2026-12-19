import type { PublicVideoListItem } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  isMissingVideo,
  parseStartSecond,
  pickSameCategoryVideos,
} from '../../../src/features/public-video/model/video-detail'

describe('parseStartSecond', () => {
  it.each([
    ['0', 0],
    ['95', 95],
  ])('0 이상 정수 %j는 시작 시각 %d초다', (t, expected) => {
    expect(parseStartSecond(t)).toBe(expected)
  })

  it.each([
    [undefined],
    [''],
    ['-5'],
    ['abc'],
    ['1.5'],
    ['1e3'],
    [' 12'],
    ['99999999999999999999'],
    [['10', '20']],
  ])('%j는 무시한다(시작 시각 없음)', (t) => {
    expect(parseStartSecond(t)).toBeUndefined()
  })
})

describe('pickSameCategoryVideos', () => {
  it('지금 영상을 빼고 목록 순서대로 최대 4편을 고른다', () => {
    const items = ['a', 'b', 'now', 'c', 'd', 'e'].map(toListItem)

    expect(pickSameCategoryVideos(items, 'now').map((item) => item.videoId)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
    expect(pickSameCategoryVideos([toListItem('now')], 'now')).toEqual([])
  })
})

describe('isMissingVideo', () => {
  it.each([
    ['404(공개 불가)', { ok: false, failure: 'http', status: 404, message: '' }, true],
    ['400(id 형식 오류)', { ok: false, failure: 'http', status: 400, message: '' }, true],
    ['500', { ok: false, failure: 'http', status: 500, message: '' }, false],
    ['연결 실패', { ok: false, failure: 'unreachable', message: '' }, false],
    ['성공', { ok: true, body: {} }, false],
  ] as const)('상세 응답 %s → 없는 영상 화면 %s', (_label, result, expected) => {
    expect(isMissingVideo(result)).toBe(expected)
  })
})

function toListItem(videoId: string): PublicVideoListItem {
  return {
    videoId,
    category: 'DEV',
    title: null,
    channelTitle: null,
    publishedAt: null,
    oneLine: '',
    summarizedAt: '2026-12-01T00:00:00.000Z',
    stats: null,
  }
}
