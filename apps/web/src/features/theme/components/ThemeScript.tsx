'use client'

import { buildThemeScript } from '../model/theme'

/**
 * 첫 그림 깜빡임을 막는 인라인 스크립트. 서버 HTML에서만 실행되게 하고,
 * 클라이언트 렌더에서는 text/plain으로 두어 React의 script 경고와 재실행을 피한다(Next 가이드 preventing-flash-before-hydration).
 */
export function ThemeScript() {
  return (
    <script
      type={typeof window === 'undefined' ? 'text/javascript' : 'text/plain'}
      suppressHydrationWarning
      // biome-ignore lint/security/noDangerouslySetInnerHtml: 외부 입력 없이 코드에서 만든 고정 스크립트다
      dangerouslySetInnerHTML={{ __html: buildThemeScript() }}
    />
  )
}
