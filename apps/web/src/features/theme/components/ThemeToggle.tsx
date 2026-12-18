'use client'

import { useLayoutEffect, useState } from 'react'
import {
  DARK_SCHEME_QUERY,
  resolveInitialTheme,
  THEME_STORAGE_KEY,
  type Theme,
} from '../model/theme'

/**
 * 머리줄 "다크 모드" 버튼. 눌린 모양은 <html data-theme>을 보는 theme-dark: 변형으로 칠해
 * 하이드레이션 전에도 인라인 스크립트가 정한 테마와 맞는다. aria-pressed는 하이드레이션 뒤 맞춘다.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('light')

  // 개발 모드 재마운트는 <html> 속성을 지우므로 같은 규칙으로 다시 적용한다. 저장값이 없으면 OS 설정 변경도 따른다
  useLayoutEffect(() => {
    const media = window.matchMedia(DARK_SCHEME_QUERY)
    function applyCurrentTheme() {
      setTheme(applyTheme(resolveInitialTheme(readStoredTheme(), media.matches)))
    }
    applyCurrentTheme()
    media.addEventListener('change', applyCurrentTheme)
    return () => media.removeEventListener('change', applyCurrentTheme)
  }, [])

  function toggleTheme() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    saveTheme(next)
    setTheme(applyTheme(next))
  }

  return (
    <button
      type="button"
      aria-pressed={theme === 'dark'}
      onClick={toggleTheme}
      className="col-[-2/-1] inline-flex min-h-11 cursor-pointer items-center gap-2 justify-self-end whitespace-nowrap rounded-none border-2 border-ink bg-transparent px-3.5 font-black text-ink text-sm hover:border-accent-ink hover:text-accent-ink max-sm:row-start-1 theme-dark:bg-ink theme-dark:text-paper theme-dark:hover:border-accent-ink theme-dark:hover:bg-accent-ink theme-dark:hover:text-paper"
    >
      <span
        aria-hidden="true"
        className="size-3.5 rounded-full border-2 border-current bg-[linear-gradient(90deg,currentColor_50%,transparent_50%)]"
      />
      다크 모드
    </button>
  )
}

function readStoredTheme(): string | null {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY)
  } catch {
    return null
  }
}

function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // 저장이 막혀도 이번 화면에서는 바뀐다
  }
}

function applyTheme(theme: Theme): Theme {
  const root = document.documentElement
  root.setAttribute('data-theme', theme)
  root.style.colorScheme = theme
  return theme
}
