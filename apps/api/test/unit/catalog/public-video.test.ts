// 공개 카탈로그 영상 피드·상세의 응답 조립(화이트리스트)·쪽 나누기·커서(catalog/domain/public-video.ts).
// 대표 요약 선택·정렬·쪽 이어 받기는 test/db/catalog.db.test.ts, 무인증·400·404 배선은 test/http/catalog.http.test.ts.
import { type NormalizedSummary, VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import { describe, expect, it } from 'vitest'
import {
  encodePublicFeedCursor,
  PUBLIC_VIDEO_PAGE_SIZE,
  parsePublicFeedCursor,
  type SummaryHeadlineSource,
  toPublicVideoDetail,
  toPublicVideoListPage,
} from '../../../src/modules/catalog/domain/public-video.js'

const summarizedAt = new Date('2026-12-10T00:00:00.000Z')

/** pipeline이 읽어 준 저장된 요약: 워커가 보낸 운영 값(model·attempts·createdAtMs)까지 있다 */
const storedSummary: NormalizedSummary = {
  model: 'gemma4:12b',
  createdAtMs: summarizedAt.getTime(),
  attempts: 2,
  oneLine: '합성 한 줄 요약',
  keyPoints: ['합성 핵심'],
  details: [{ start: 1, content: '합성 상세' }],
  terms: [{ term: '합성 용어', description: '합성 설명' }],
  watchPoints: [
    {
      audience: '합성 시청자',
      reason: '합성 이유',
      scenes: [{ start: 3, description: '합성 장면' }],
    },
  ],
  aiTech: ['합성 AI 기술'],
  generalTech: ['합성 일반 기술'],
}

const video = {
  title: '합성 영상 제목',
  channelTitle: '합성 채널',
  thumbnailUrl: 'https://example.test/thumb.jpg',
  publishedAt: new Date('2026-12-01T09:00:00.000Z'),
}

const detailKeys = [
  'aiTech',
  'category',
  'channelTitle',
  'details',
  'generalTech',
  'keyPoints',
  'oneLine',
  'publishedAt',
  'stats',
  'summarizedAt',
  'terms',
  'title',
  'videoId',
  'watchPoints',
]

describe('공개 응답 필드(화이트리스트)', () => {
  it('상세는 요약의 운영 값(model·attempts·createdAtMs)을 싣지 않고 계약 필드만 옮긴다(장면 시각 start → startSec)', () => {
    const detail = toPublicVideoDetail(
      {
        videoId: 'Public_v-01',
        category: 'DEV',
        createdAt: summarizedAt,
        summary: storedSummary,
        video,
      },
      undefined,
    )
    expect(Object.keys(detail).sort()).toEqual([...detailKeys].sort())
    expect(detail.details).toEqual([{ startSec: 1, content: '합성 상세' }])
    expect(detail.terms).toEqual([{ term: '합성 용어', description: '합성 설명' }])
    expect(detail.watchPoints).toEqual([
      {
        audience: '합성 시청자',
        reason: '합성 이유',
        scenes: [{ startSec: 3, description: '합성 장면' }],
      },
    ])
  })

  it('수집된 통계는 조회수·좋아요·수집 시각 세 필드만 공개한다', () => {
    const stats = {
      viewCount: 42n,
      likeCount: 0n,
      fetchedAt: summarizedAt,
      commentCount: 9n,
      missingSince: summarizedAt,
    }
    const detail = toPublicVideoDetail(
      {
        videoId: 'Public_v-01',
        category: 'DEV',
        createdAt: summarizedAt,
        summary: storedSummary,
        video,
      },
      stats,
    )
    expect(detail.stats).toEqual({
      viewCount: 42,
      likeCount: 0,
      fetchedAt: summarizedAt.toISOString(),
    })
  })

  it('상세의 영상 정보·시각은 ISO 문자열이고, 수집하지 않은 영상은 영상 정보가 null이다', () => {
    const source = {
      videoId: 'Public_v-01',
      category: 'DEV' as const,
      createdAt: summarizedAt,
      summary: storedSummary,
    }
    expect(toPublicVideoDetail({ ...source, video }, undefined)).toMatchObject({
      title: '합성 영상 제목',
      channelTitle: '합성 채널',
      publishedAt: '2026-12-01T09:00:00.000Z',
      summarizedAt: '2026-12-10T00:00:00.000Z',
    })
    expect(toPublicVideoDetail({ ...source, video: null }, undefined)).toMatchObject({
      title: null,
      channelTitle: null,
      publishedAt: null,
    })
  })

  it('목록 항목은 계약 필드 집합만 갖는다(행에 다른 값이 있어도 옮기지 않는다)', () => {
    const row = {
      videoId: 'Public_v-01',
      category: 'DEV' as const,
      oneLine: '합성 한 줄',
      createdAt: summarizedAt,
      video,
      jobKey: 'x',
      featuredAt: summarizedAt.toISOString(),
      featuredBy: 'synthetic-admin',
      reasonText: '합성 추천 사유',
    }
    const { items, featured } = toPublicVideoListPage([row], true, row, new Map())
    expect(items.map((item) => Object.keys(item).sort())).toEqual([
      [
        'category',
        'channelTitle',
        'oneLine',
        'publishedAt',
        'stats',
        'summarizedAt',
        'title',
        'videoId',
      ],
    ])
    expect(items[0]).toMatchObject({
      title: '합성 영상 제목',
      summarizedAt: summarizedAt.toISOString(),
    })
    expect(featured).toEqual({ video: items[0], source: 'manual' })
  })
})

describe('공개 목록 쪽 나누기(toPublicVideoListPage)', () => {
  it('한 쪽보다 많이 읽었으면 한 쪽만 싣고 마지막 항목의 정렬 키로 다음 커서를 만든다', () => {
    const rows = makeRows(PUBLIC_VIDEO_PAGE_SIZE + 1)
    const page = toPublicVideoListPage(rows, true, null, new Map())
    expect(page.items).toHaveLength(PUBLIC_VIDEO_PAGE_SIZE)
    const last = rows[PUBLIC_VIDEO_PAGE_SIZE - 1] as SummaryHeadlineSource
    expect(parsePublicFeedCursor(page.nextCursor ?? '', VIDEO_ID_PATTERN)).toEqual({
      summarizedAt: last.createdAt,
      videoId: last.videoId,
    })
  })

  it('딱 한 쪽이면 다음 커서가 null이다', () => {
    const page = toPublicVideoListPage(makeRows(PUBLIC_VIDEO_PAGE_SIZE), true, null, new Map())
    expect(page.items).toHaveLength(PUBLIC_VIDEO_PAGE_SIZE)
    expect(page.nextCursor).toBeNull()
  })
})

describe('공개 목록 추천', () => {
  it('공개 가능한 지정 영상이 첫 항목보다 오래됐어도 우선하고 목록에도 유지한다', () => {
    const rows = makeRows(2)
    const page = toPublicVideoListPage(rows, true, rows[1], new Map())
    expect(page.items).toHaveLength(2)
    expect(page.featured).toEqual({ video: page.items[1], source: 'manual' })
  })

  it('공개 가능한 지정 영상이 없으면 첫 항목을 추천한다', () => {
    const page = toPublicVideoListPage(makeRows(2), true, null, new Map())
    expect(page.featured).toEqual({ video: page.items[0], source: 'latest' })
  })

  it('첫 쪽에 지정 영상도 목록 항목도 없으면 추천은 null이다', () => {
    expect(toPublicVideoListPage([], true, null, new Map()).featured).toBeNull()
  })

  it('다음 쪽은 목록에 영상이 있어도 추천이 null이다', () => {
    const rows = makeRows(1)
    expect(toPublicVideoListPage(rows, false, rows[0], new Map()).featured).toBeNull()
  })
})

describe('공개 목록 커서', () => {
  it('만든 커서를 다시 해석하면 같은 정렬 키다', () => {
    const cursor = { summarizedAt, videoId: 'Public_v-01' }
    const text = encodePublicFeedCursor(cursor)
    expect(text).not.toContain('Public_v-01')
    expect(parsePublicFeedCursor(text, VIDEO_ID_PATTERN)).toEqual(cursor)
  })

  it.each([
    ['빈 문자열', ''],
    ['base64url 밖의 문자', `${encodePublicFeedCursor({ summarizedAt, videoId: 'Public_v-01' })}!`],
    ['JSON이 아님', toBase64Url('not-json')],
    ['배열 길이가 2가 아님', toBase64Url(JSON.stringify([summarizedAt.toISOString()]))],
    ['요소가 문자열이 아님', toBase64Url(JSON.stringify([summarizedAt.getTime(), 'Public_v-01']))],
    ['시각이 아님', toBase64Url(JSON.stringify(['어제', 'Public_v-01']))],
    ['영상 ID 형식이 아님', toBase64Url(JSON.stringify([summarizedAt.toISOString(), 'short']))],
    ['정규 ISO가 아닌 시각', toBase64Url(JSON.stringify(['2026-12-10', 'Public_v-01']))],
  ])('해석할 수 없으면 null이다: %s', (_label, text) => {
    expect(parsePublicFeedCursor(text, VIDEO_ID_PATTERN)).toBeNull()
  })
})

function makeRows(count: number): SummaryHeadlineSource[] {
  return Array.from({ length: count }, (_, index) => ({
    videoId: `Public_v-${String(index).padStart(2, '0')}`,
    category: 'DEV',
    oneLine: `합성 한 줄 ${index}`,
    createdAt: new Date(summarizedAt.getTime() - index * 1000),
    video: null,
  }))
}

function toBase64Url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url')
}
