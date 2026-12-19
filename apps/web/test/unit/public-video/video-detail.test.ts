import type { PublicVideoListItem } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  findNextSectionStart,
  findPreviousSectionStart,
  findSectionIndexAt,
  isMissingVideo,
  parseStartSecond,
  pickSameCategoryVideos,
  toDetailTimeline,
  toKeyScenes,
  toQueueStep,
  toVideoShareUrl,
  toWatchEstimate,
} from '../../../src/features/public-video/model/video-detail'

// 구간 시작: 10·40·100·130초(앞 구간 길이 중앙값 30초 → 임시 꼬리는 최소값 45초)
const DETAILS = [130, 10, 100, 40].map((startSec) => ({ startSec, content: `${startSec}초 내용` }))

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

describe('toDetailTimeline', () => {
  it('영상 길이를 모르면 시각순으로 정렬하고 마지막 구간 끝을 임시로 계산한다', () => {
    const timeline = toDetailTimeline(DETAILS, null)

    expect(timeline.isProvisional).toBe(true)
    expect(timeline.endSec).toBe(175)
    expect(timeline.sections.map((section) => [section.startSec, section.endSec])).toEqual([
      [10, 40],
      [40, 100],
      [100, 130],
      [130, 175],
    ])
    expect(timeline.sections[0].content).toBe('10초 내용')
  })

  it('영상 길이를 알면 마지막 구간 끝은 영상 길이다', () => {
    const timeline = toDetailTimeline(DETAILS, 989.5)

    expect(timeline.isProvisional).toBe(false)
    expect(timeline.endSec).toBe(989.5)
    expect(timeline.sections.at(-1)).toMatchObject({ startSec: 130, endSec: 989.5 })
  })
})

describe('findSectionIndexAt', () => {
  const timeline = toDetailTimeline(DETAILS, 300)

  it.each([
    [0, null],
    [9.7, null],
    [9.8, 0],
    [10, 0],
    [39.9, 1],
    [40, 1],
    [99, 1],
    [130, 3],
    [500, 3],
  ])('%d초의 지금 구간은 %j(첫 구간 앞은 null, 시작 0.25초 전부터 그 구간)', (atSec, expected) => {
    expect(findSectionIndexAt(timeline, atSec)).toBe(expected)
  })
})

describe('findPreviousSectionStart', () => {
  const timeline = toDetailTimeline(DETAILS, 300)

  it.each([
    ['도입 중이면 영상 처음', 5, 0],
    ['첫 구간 3초 안이면 영상 처음', 12, 0],
    ['첫 구간 3초가 지났으면 첫 구간 처음', 20, 10],
    ['구간 3초 안이면 앞 구간 처음', 102, 40],
    ['구간 3초가 지났으면 지금 구간 처음', 110, 100],
  ])('%s', (_label, atSec, expected) => {
    expect(findPreviousSectionStart(timeline, atSec)).toBe(expected)
  })

  it('이미 영상 처음이면 없다', () => {
    expect(findPreviousSectionStart(timeline, 0)).toBeNull()
  })
})

describe('findNextSectionStart', () => {
  const timeline = toDetailTimeline(DETAILS, 300)

  it.each([
    ['도입 중이면 첫 구간', 0, 10],
    ['구간 중이면 다음 구간', 50, 100],
  ])('%s', (_label, atSec, expected) => {
    expect(findNextSectionStart(timeline, atSec)).toBe(expected)
  })

  it('마지막 구간이면 없다', () => {
    expect(findNextSectionStart(timeline, 200)).toBeNull()
  })
})

describe('toKeyScenes', () => {
  it('영상 길이를 알면 마지막 장면 끝(최소 5초)이 길이를 넘지 않는다', () => {
    const timeline = toDetailTimeline(DETAILS, 140)
    const scenes = toKeyScenes([{ startSec: 138, description: '끝 직전 장면' }], timeline, 140)

    expect(scenes).toEqual([{ startSec: 138, endSec: 140, description: '끝 직전 장면' }])
  })

  it('영상 길이가 마지막 구간 시작과 같아 칸 타임라인이 늘어나도 장면은 실제 길이 안이다', () => {
    const timeline = toDetailTimeline(DETAILS, 130)
    const scenes = toKeyScenes(
      [
        { startSec: 128, description: '끝 직전 장면' },
        { startSec: 135, description: '길이 뒤 장면' },
      ],
      timeline,
      130,
    )

    expect(timeline.endSec).toBe(145)
    expect(scenes).toEqual([{ startSec: 128, endSec: 130, description: '끝 직전 장면' }])
  })
})

describe('toQueueStep', () => {
  const scenes = [
    { startSec: 10, endSec: 40, description: '첫 장면' },
    { startSec: 100, endSec: 130, description: '둘째 장면' },
  ]
  const settled = 2000

  it.each([
    ['장면 중이면 그대로', 0, 25, { kind: 'stay' }],
    ['장면 끝 0.3초 전에 이르면 다음 장면', 0, 39.7, { kind: 'next', index: 1 }],
    ['마지막 장면 끝이면 끝', 1, 129.8, { kind: 'finish' }],
    ['장면 시작 3초 넘게 앞이면 멈춤', 1, 96.9, { kind: 'stop' }],
    ['장면 끝 3초 넘게 뒤면 멈춤', 0, 43.1, { kind: 'stop' }],
  ] as const)('%s', (_label, index, atSec, expected) => {
    expect(toQueueStep(scenes, index, atSec, settled)).toEqual(expected)
  })

  it('이어보기가 옮긴 직후 1.5초 안에는 범위 밖이어도 멈추지 않는다', () => {
    expect(toQueueStep(scenes, 1, 39, 1000)).toEqual({ kind: 'stay' })
  })
})

describe('toWatchEstimate', () => {
  const scenes = [
    { startSec: 10, endSec: 40, description: '' },
    { startSec: 100, endSec: 130, description: '' },
  ]

  it('핵심만은 장면 길이 합, 비율은 영상 길이 대비 %다', () => {
    expect(toWatchEstimate(scenes, 300)).toEqual({ fullSec: 300, keySec: 60, keyPercent: 20 })
  })

  it('영상 길이를 모르면 값이 없다', () => {
    expect(toWatchEstimate(scenes, null)).toBeNull()
  })
})

describe('toVideoShareUrl', () => {
  it('이 사이트 상세 주소에 재생 시각을 소수 버린 초로 붙인다', () => {
    expect(toVideoShareUrl('https://aitube.example', 'abc123DEF_-', 95.8)).toBe(
      'https://aitube.example/videos/abc123DEF_-?t=95',
    )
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
