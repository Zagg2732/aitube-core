import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FailureAlert } from '../../src/components/FailureAlert'

describe('조회 실패 안내(FailureAlert)', () => {
  it.each([
    ['unreachable', 'API에 연결할 수 없습니다'],
    ['http', 'API가 오류 상태를 반환했습니다'],
    ['unauthorized', '로그인이 필요합니다'],
  ] as const)('%s 실패는 원인별 제목과 고정 안내를 alert로 보여준다', (failure, title) => {
    const html = renderToStaticMarkup(
      createElement(FailureAlert, { failure, message: '합성 안내' }),
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain(title)
    expect(html).toContain('합성 안내')
  })
})
