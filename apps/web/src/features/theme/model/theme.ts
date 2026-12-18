export type Theme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'aitube-theme'
export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)'

/**
 * 저장값이 light·dark면 그 값, 없거나 다른 값이면 OS 설정을 따른다.
 * 첫 그림 전 인라인 스크립트가 이 함수 원문을 그대로 실행하므로 바깥 이름을 참조하지 않는다.
 */
export function resolveInitialTheme(storedTheme: string | null, isSystemDark: boolean): Theme {
  if (storedTheme === 'dark' || storedTheme === 'light') return storedTheme
  return isSystemDark ? 'dark' : 'light'
}

/** 첫 그림 전에 <html>의 data-theme·color-scheme을 정하는 스크립트. 규칙은 resolveInitialTheme 하나를 쓴다 */
export function buildThemeScript(): string {
  const storageKey = JSON.stringify(THEME_STORAGE_KEY)
  const query = JSON.stringify(DARK_SCHEME_QUERY)
  return [
    '(function(){var stored=null;',
    `try{stored=localStorage.getItem(${storageKey})}catch(e){}`,
    `var isSystemDark=!!(window.matchMedia&&window.matchMedia(${query}).matches);`,
    `var theme=(${resolveInitialTheme.toString()})(stored,isSystemDark);`,
    'var root=document.documentElement;',
    "root.setAttribute('data-theme',theme);root.style.colorScheme=theme})()",
  ].join('')
}
