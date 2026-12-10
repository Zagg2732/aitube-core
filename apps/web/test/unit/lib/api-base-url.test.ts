import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveApiBaseUrl } from '../../../src/lib/api-base-url'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('API 기본 주소 결정(resolveApiBaseUrl)', () => {
  it.each([
    ['없으면', undefined, 'http://127.0.0.1:3001'],
    ['공백뿐이면', '  ', 'http://127.0.0.1:3001'],
    ['있으면', ' http://api.internal:4000 ', 'http://api.internal:4000'],
  ])('API_BASE_URL이 %s 그에 맞는 주소를 쓴다', (_label, value, expected) => {
    vi.stubEnv('API_BASE_URL', value)
    expect(resolveApiBaseUrl()).toBe(expected)
  })
})
