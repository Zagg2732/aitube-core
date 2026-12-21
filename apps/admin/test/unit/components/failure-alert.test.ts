import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FailureAlert } from '../../../src/components/FailureAlert'

describe('관리자 조회 실패 안내(FailureAlert)', () => {
  it('세션 만료·폐기(unauthorized)는 관리자 로그인 제목을 alert로 보여준다', () => {
    const html = renderToStaticMarkup(
      createElement(FailureAlert, { failure: 'unauthorized', message: '합성 안내' }),
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('관리자 로그인이 필요합니다')
    expect(html).toContain('합성 안내')
  })
})
