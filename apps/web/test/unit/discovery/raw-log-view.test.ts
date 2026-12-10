import type { RawLogDetail } from '@aitube/contracts'
import { describe, expect, it } from 'vitest'
import {
  formatRawLogDetail,
  toRawLogChannelHref,
  toRawLogDetailHref,
} from '../../../src/features/discovery/components/raw-log-view'

describe('원본 응답 화면 링크·표시', () => {
  it('채널 카드 링크는 채널 식별자를 경로 한 세그먼트로 인코딩한다', () => {
    expect(toRawLogChannelHref('UC합성/채널?')).toBe(
      '/admin/discovery/raw/UC%ED%95%A9%EC%84%B1%2F%EC%B1%84%EB%84%90%3F',
    )
  })

  it('항목을 선택하면 식별자를 상세 선택 쿼리에 넣는다', () => {
    expect(toRawLogDetailHref('abcdef0123456789abcdef01')).toBe('?id=abcdef0123456789abcdef01')
  })

  it('상세 메타데이터·매개변수·본문을 두 칸 들여쓴 일반 JSON 문자열로 표시한다', () => {
    const detail: RawLogDetail = {
      id: 'abcdef0123456789abcdef01',
      resource: 'channels',
      status: 200,
      ok: true,
      fetchedAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2026-12-31T00:00:00.000Z',
      durationMs: 3,
      params: { part: 'snippet' },
      body: { 제목: '<b>합성</b>' },
    }
    const formatted = formatRawLogDetail(detail)
    expect(formatted).toContain('\n  "params": {\n    "part": "snippet"')
    expect(JSON.parse(formatted)).toEqual(detail)
  })
})
