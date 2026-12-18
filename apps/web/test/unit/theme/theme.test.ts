import { describe, expect, it } from 'vitest'
import { resolveInitialTheme } from '@/features/theme/model/theme'

describe('resolveInitialTheme', () => {
  it('저장값 dark·light는 그대로 쓰고, 없거나 이상한 값이면 OS 설정을 따른다', () => {
    expect(resolveInitialTheme('dark', false)).toBe('dark')
    expect(resolveInitialTheme('light', true)).toBe('light')
    expect(resolveInitialTheme(null, true)).toBe('dark')
    expect(resolveInitialTheme(null, false)).toBe('light')
    expect(resolveInitialTheme('blue', true)).toBe('dark')
    expect(resolveInitialTheme('blue', false)).toBe('light')
  })
})
