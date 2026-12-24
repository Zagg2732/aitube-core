import type { AdminVideoJobs } from '@aitube/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FeaturedVideoCard } from '../../../src/features/catalog/components/FeaturedVideoCard'
import { FeaturedVideoForm } from '../../../src/features/catalog/components/FeaturedVideoForm'
import { JobList } from '../../../src/features/pipeline/components/JobList'

const VIDEO_ID = 'Ab3_dE-fGhI'
const FEATURED_AT = '2026-12-16T00:00:00.000Z'
const THUMBNAIL_URL = 'https://images.example.test/synthetic.jpg'
const VIDEO = { title: '추천 영상 제목', channelTitle: '합성 채널', thumbnailUrl: THUMBNAIL_URL }
const FEATURED = {
  videoId: VIDEO_ID,
  href: `/admin/jobs/${VIDEO_ID}`,
  featuredAt: FEATURED_AT,
  reasonText: '합성 추천 사유',
  ...VIDEO,
}
const TABLE_ROW_PATTERN = /<tr\b[^>]*>(.*?)<\/tr>/gs

describe('현재 추천 카드', () => {
  it('추천 API가 준 제목·채널·썸네일과 지정 정보 및 해제 버튼을 표시한다(목록의 쪽과 무관)', () => {
    const html = renderToStaticMarkup(
      createElement(FeaturedVideoCard, { featured: FEATURED, clearAction: submit }),
    )

    expect(html).toContain('현재 추천')
    expect(html).toContain(VIDEO.title)
    expect(html).toContain(VIDEO.channelTitle)
    expect(html).toContain(`src="${THUMBNAIL_URL}"`)
    expect(html).toContain(`href="${FEATURED.href}"`)
    expect(html).toContain('합성 추천 사유')
    expect(html).toContain(`dateTime="${FEATURED_AT}"`)
    expect(html).toContain('추천 해제</button>')
  })

  it('수집 정보가 없는 추천 영상은 영상 ID로 상세 화면에 연결하고 해제는 제공한다', () => {
    const html = renderToStaticMarkup(
      createElement(FeaturedVideoCard, {
        featured: {
          ...FEATURED,
          reasonText: null,
          title: null,
          channelTitle: null,
          thumbnailUrl: null,
        },
        clearAction: submit,
      }),
    )

    expect(html).toContain(`href="${FEATURED.href}"`)
    expect(html).toContain(`>${VIDEO_ID}</a>`)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('합성 추천 사유')
    expect(html).toContain('추천 해제</button>')
  })

  it('지정이 없으면 최신 영상 안내를 표시한다', () => {
    const html = renderToStaticMarkup(
      createElement(FeaturedVideoCard, { featured: null, clearAction: submit }),
    )

    expect(html).toContain('지정된 추천 없음 · 공개 피드는 최신 영상을 보여줍니다')
    expect(html).not.toContain('추천 해제</button>')
  })
})

describe('영상 처리 목록의 추천 배지', () => {
  it('현재 추천 영상 행에만 배지를 표시한다', () => {
    const items = [createRow(VIDEO_ID, '첫 영상'), createRow('Zz9_yX-wVuT', '둘째 영상')]
    const html = renderToStaticMarkup(
      createElement(JobList, {
        result: { ok: true, body: { items, total: items.length, page: 1, size: 50 } },
        query: { status: 'all', sort: 'processed', size: 50, page: 1 },
        featuredVideoId: VIDEO_ID,
        retryAction: submit,
        rerunAction: submit,
      }),
    )
    const rows = [...html.matchAll(TABLE_ROW_PATTERN)].map((row) => row[1])

    expect(rows.find((row) => row.includes('첫 영상'))).toContain('>추천</span>')
    expect(rows.find((row) => row.includes('둘째 영상'))).not.toContain('>추천</span>')
  })
})

describe('상세 추천 지정 폼', () => {
  it('현재 추천이면 표시와 기존 사유를 렌더한다', () => {
    const html = renderToStaticMarkup(
      createElement(FeaturedVideoForm, {
        action: submit,
        currentFeatured: { reasonText: '기존 사유' },
      }),
    )

    expect(html).toContain('현재 추천 중')
    expect(html).toContain('기존 사유</textarea>')
  })

  it('현재 추천이 아니면 비어 있는 선택 사유 입력과 지정 버튼을 표시한다', () => {
    const html = renderToStaticMarkup(
      createElement(FeaturedVideoForm, { action: submit, currentFeatured: null }),
    )

    expect(html).not.toContain('현재 추천 중')
    expect(html).toContain('추천 사유 (선택)')
    expect(html).toContain('name="reasonText"')
    expect(html).toContain('maxLength="1000"')
    expect(html).toContain('></textarea>')
    expect(html).toContain('추천 지정</button>')
  })
})

async function submit() {
  return undefined
}

function createRow(videoId: string, title: string): AdminVideoJobs {
  return {
    videoId,
    title,
    channelTitle: null,
    thumbnailUrl: null,
    transcribe: {
      jobKey: `transcribe-${videoId}`,
      state: 'COMPLETED',
      generation: 1,
      attempt: 1,
      failureKind: null,
      failureStage: null,
    },
    publishedAt: null,
    viewCount: null,
    likeCount: null,
    summarize: null,
    transcriptRepetition: null,
    updatedAt: FEATURED_AT,
  }
}
