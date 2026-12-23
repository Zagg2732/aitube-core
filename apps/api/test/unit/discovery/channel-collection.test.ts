// 채널 수집 규칙(domain/channel-collection.ts) 단위 테스트: 수집 기간 경계, 영상 선별, 최신순 상한, 길이 파싱, YouTube 호출 재시도.
// 페이지를 넘기며 고르는 흐름·재시도 횟수 기록은 discovery-collection.service.test.ts, 시작·예약·잡은 test/db/channel-collection.db.test.ts.
import { describe, expect, it } from 'vitest'
import {
  COLLECTION_MAX_VIDEOS,
  computeWindowStart,
  nextRetryDelayMs,
  parseIsoDuration,
  pickNewest,
  type SelectedVideo,
  selectCollectable,
  splitByWindow,
  type UploadEntry,
  type VideoFacts,
} from '../../../src/modules/discovery/domain/channel-collection.js'

const NOW = new Date('2026-12-15T09:00:00.000Z')
const STATS = { viewCount: 100n, likeCount: null, commentCount: 5n, fetchedAt: NOW }

describe('수집 기간(computeWindowStart·splitByWindow)', () => {
  it('기간 시작은 3달 전 같은 시각이다', () => {
    expect(computeWindowStart(NOW)).toEqual(new Date('2026-09-15T09:00:00.000Z'))
  })

  it('기간 시작과 같은 시각은 기간 안이고, 1ms라도 이르면 밖이며 경계를 넘은 것으로 본다', () => {
    const start = computeWindowStart(NOW)
    const inside = entry('in-boundary', start)
    const outside = entry('just-before', new Date(start.getTime() - 1))
    expect(splitByWindow([inside], start)).toEqual({ inWindow: [inside], isBoundaryCrossed: false })
    expect(splitByWindow([inside, outside], start)).toEqual({
      inWindow: [inside],
      isBoundaryCrossed: true,
    })
  })
})

describe('영상 선별(selectCollectable)', () => {
  it.each<[string, VideoFacts | undefined, boolean]>([
    // 쇼츠 경계: 180초 이하는 빼고 181초부터 넣는다
    ['180초(쇼츠)', facts(180), false],
    ['181초', facts(181), true],
    ['진행 중 생방송', facts(3600, 'live'), false],
    ['예정(프리미어 포함)', facts(3600, 'upcoming'), false],
    ['방송 상태 없음', facts(600, null), true],
    ['길이를 읽지 못함', facts(null), false],
    // 삭제·비공개 영상은 videos.list 응답에 없다
    ['상세 없음', undefined, false],
  ])('%s → 수집 %s', (_label, videoFacts, expected) => {
    const candidate = entry('candidate01', NOW)
    const factsByVideo = new Map(videoFacts === undefined ? [] : [['candidate01', videoFacts]])
    const selected = selectCollectable([candidate], factsByVideo)
    expect(selected).toEqual(
      expected
        ? [{ ...candidate, durationSeconds: videoFacts?.durationSeconds, stats: STATS }]
        : [],
    )
  })
})

describe('최신순 상한(pickNewest)', () => {
  it('게시 시각 내림차순(같으면 영상 ID 순)으로 정렬하고 최대 30편만 남긴다', () => {
    const videos = [...Array(COLLECTION_MAX_VIDEOS + 2).keys()].map((n) =>
      selected(`v${String(n).padStart(2, '0')}`, new Date(NOW.getTime() - n * 60_000)),
    )
    const tie = selected('a-same-time', videos[1].publishedAt)
    const picked = pickNewest([...videos].reverse().concat(tie))
    expect(picked).toHaveLength(COLLECTION_MAX_VIDEOS)
    expect(picked.slice(0, 3).map((video) => video.videoId)).toEqual(['v00', 'a-same-time', 'v01'])
    expect(picked.at(-1)?.videoId).toBe('v28')
  })
})

describe('영상 길이(parseIsoDuration)', () => {
  it.each<[string, number | null]>([
    ['PT3M', 180],
    ['PT1H2M3S', 3723],
    ['P1DT1S', 86_401],
    ['PT45S', 45],
    // 형식이 다르면 null(선별에서 빠진다)
    ['P', null],
    ['PT', null],
    ['3M', null],
    ['', null],
  ])('%s → %s', (text, expected) => {
    expect(parseIsoDuration(text)).toBe(expected)
  })
})

describe('YouTube 호출 재시도(nextRetryDelayMs)', () => {
  it.each<[number, number | null]>([
    [0, 2_000],
    [1, 4_000],
    [2, 8_000],
    // 재시도 3번을 다 쓰면 실패로 끝낸다
    [3, null],
  ])('일시 오류, 재시도 %i번 뒤 → %s', (retriesUsed, expected) => {
    expect(nextRetryDelayMs('youtube_api_error', retriesUsed)).toBe(expected)
  })

  it.each(['quota_exceeded', 'raw_log_save_failed', 'api_key_missing'] as const)(
    '%s는 다시 부르지 않는다',
    (code) => {
      expect(nextRetryDelayMs(code, 0)).toBeNull()
    },
  )
})

function entry(videoId: string, publishedAt: Date): UploadEntry {
  return { videoId, publishedAt, title: `합성 ${videoId}`, description: '', thumbnailUrl: null }
}

function selected(videoId: string, publishedAt: Date): SelectedVideo {
  return { ...entry(videoId, publishedAt), durationSeconds: 600, stats: STATS }
}

function facts(
  durationSeconds: number | null,
  liveBroadcastContent: string | null = 'none',
): VideoFacts {
  return { durationSeconds, liveBroadcastContent, stats: STATS }
}
