// 공개 영상 피드·상세의 응답 조립·커서(domain/public-video.ts)와 요약 본문 매핑(repository/public-video.mapper.ts).
// 대표 요약 선택·정렬·쪽 이어 받기는 test/db/public-video.db.test.ts, 무인증·400·404 배선은 test/http/public-video.http.test.ts.
import { type NormalizedSummary, VIDEO_ID_PATTERN } from '@aitube/job-contracts'
import { describe, expect, it } from 'vitest'
import {
  encodePublicFeedCursor,
  PUBLIC_VIDEO_PAGE_SIZE,
  type PublicSummaryRow,
  type PublicVideoSource,
  parsePublicFeedCursor,
  toPublicVideoDetail,
  toPublicVideoListPage,
} from '../../../src/modules/pipeline/domain/public-video.js'
import { toPublicSummaryBody } from '../../../src/modules/pipeline/repository/public-video.mapper.js'

const summarizedAt = new Date('2026-12-10T00:00:00.000Z')

/** 워커가 보낸 운영 값(model·attempts·createdAtMs)까지 있는 저장된 요약 */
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

const source: PublicVideoSource = {
  title: '합성 영상 제목',
  channelTitle: '합성 채널',
  publishedAt: new Date('2026-12-01T09:00:00.000Z'),
}

describe('공개 응답 필드(화이트리스트)', () => {
  it('요약 본문은 공개 필드만 옮기고 운영 값(model·attempts·createdAtMs)은 싣지 않는다', () => {
    const body = toPublicSummaryBody(storedSummary)
    expect(Object.keys(body).sort()).toEqual(
      ['aiTech', 'details', 'generalTech', 'keyPoints', 'oneLine', 'terms', 'watchPoints'].sort(),
    )
    expect(body.details).toEqual([{ startSec: 1, content: '합성 상세' }])
    expect(body.watchPoints[0]?.scenes).toEqual([{ startSec: 3, description: '합성 장면' }])
  })

  it('상세는 계약 필드 집합만 갖고, 수집하지 않은 영상은 영상 정보가 null이다', () => {
    const summary = {
      videoId: 'Public_v-01',
      summarizedAt,
      body: toPublicSummaryBody(storedSummary),
    }
    const detail = toPublicVideoDetail(summary, source)
    expect(Object.keys(detail).sort()).toEqual(
      [
        'aiTech',
        'channelTitle',
        'details',
        'generalTech',
        'keyPoints',
        'oneLine',
        'publishedAt',
        'summarizedAt',
        'terms',
        'title',
        'videoId',
        'watchPoints',
      ].sort(),
    )
    expect(detail).toMatchObject({
      title: '합성 영상 제목',
      channelTitle: '합성 채널',
      publishedAt: '2026-12-01T09:00:00.000Z',
      summarizedAt: '2026-12-10T00:00:00.000Z',
    })
    expect(toPublicVideoDetail(summary, undefined)).toMatchObject({
      title: null,
      channelTitle: null,
      publishedAt: null,
    })
  })

  it('목록 항목은 계약 필드 집합만 갖는다(행에 다른 값이 있어도 옮기지 않는다)', () => {
    const row = { videoId: 'Public_v-01', oneLine: '합성 한 줄', summarizedAt, jobKey: 'x' }
    const { items } = toPublicVideoListPage([row], new Map([['Public_v-01', source]]))
    expect(items.map((item) => Object.keys(item).sort())).toEqual([
      ['channelTitle', 'oneLine', 'publishedAt', 'summarizedAt', 'title', 'videoId'],
    ])
  })
})

describe('공개 목록 쪽 나누기(toPublicVideoListPage)', () => {
  it('한 쪽보다 많이 읽었으면 한 쪽만 싣고 마지막 항목의 정렬 키로 다음 커서를 만든다', () => {
    const rows = makeRows(PUBLIC_VIDEO_PAGE_SIZE + 1)
    const page = toPublicVideoListPage(rows, new Map())
    expect(page.items).toHaveLength(PUBLIC_VIDEO_PAGE_SIZE)
    const last = rows[PUBLIC_VIDEO_PAGE_SIZE - 1] as PublicSummaryRow
    expect(parsePublicFeedCursor(page.nextCursor ?? '', VIDEO_ID_PATTERN)).toEqual({
      summarizedAt: last.summarizedAt,
      videoId: last.videoId,
    })
  })

  it('딱 한 쪽이면 다음 커서가 null이다', () => {
    const page = toPublicVideoListPage(makeRows(PUBLIC_VIDEO_PAGE_SIZE), new Map())
    expect(page.items).toHaveLength(PUBLIC_VIDEO_PAGE_SIZE)
    expect(page.nextCursor).toBeNull()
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

function makeRows(count: number): PublicSummaryRow[] {
  return Array.from({ length: count }, (_, index) => ({
    videoId: `Public_v-${String(index).padStart(2, '0')}`,
    oneLine: `합성 한 줄 ${index}`,
    summarizedAt: new Date(summarizedAt.getTime() - index * 1000),
  }))
}

function toBase64Url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url')
}
