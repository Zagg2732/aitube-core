// AdminAuthService 단위 테스트: 세션 저장소의 상한·만료·폐기와 실패 제한(HTTP 흐름은 test/http/admin-auth.http.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminAuthConfig } from '../../../src/common/config/api-config.js'
import {
  AdminAuthService,
  LOGIN_FAILURE_LIMIT,
  LOGIN_FAILURE_WINDOW_MS,
  MAX_ADMIN_SESSIONS,
} from '../../../src/modules/admin-auth/admin-auth.service.js'

/** 세션 토큰: base64url 43자 */
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

const T0 = new Date('2026-12-08T00:00:00.000Z')
const config: AdminAuthConfig = {
  credentials: { username: 'synthetic-admin', password: 'synthetic-password-0001' },
  sessionTtlSeconds: 60,
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('관리자 세션 저장소(AdminAuthService)', () => {
  it(`세션은 최대 ${MAX_ADMIN_SESSIONS}개까지 유지하고 넘치면 가장 오래된 세션부터 폐기한다`, () => {
    const service = new AdminAuthService(config)
    const tokens = Array.from({ length: MAX_ADMIN_SESSIONS + 1 }, () => login(service))

    expect(new Set(tokens).size).toBe(tokens.length)
    expect(service.getSessionAdmin(tokens[0])).toBeNull()
    expect(tokens.slice(1).every((token) => service.getSessionAdmin(token) !== null)).toBe(true)
  })

  it('만료된 세션은 상한을 차지하지 않는다(새 로그인 때 먼저 정리)', () => {
    const service = new AdminAuthService(config)
    Array.from({ length: MAX_ADMIN_SESSIONS }, () => login(service))
    vi.setSystemTime(new Date(T0.getTime() + 60_000))
    const fresh = Array.from({ length: MAX_ADMIN_SESSIONS }, () => login(service))

    expect(fresh.every((token) => service.getSessionAdmin(token) !== null)).toBe(true)
  })

  it('로그아웃·알 수 없는 토큰·null은 예외 없이 끝나고, 폐기한 세션은 세션 확인도 거부한다', () => {
    const service = new AdminAuthService(config)
    const token = login(service)
    expect(service.getSession(token)).toEqual({ expiresAt: '2026-12-08T00:01:00.000Z' })

    service.logout(null)
    service.logout('unknown-synthetic-token')
    service.logout(token)
    service.logout(token)

    expect(service.getSessionAdmin(token)).toBeNull()
    expect(() => service.getSession(token)).toThrow()
  })

  it('성공한 로그인은 실패 횟수를 초기화한다', () => {
    const service = new AdminAuthService(config)
    function fail() {
      return service.login('synthetic-admin', 'wrong-synthetic-password')
    }
    for (let round = 0; round < 2; round += 1) {
      for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT - 1; attempt += 1) {
        expect(fail).toThrow('아이디 또는 비밀번호가 올바르지 않습니다.')
      }
      expect(login(service)).toMatch(SESSION_TOKEN_PATTERN)
    }
  })

  it('실패 제한은 창(15분)이 지나면 풀린다', () => {
    const service = new AdminAuthService(config)
    for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT; attempt += 1) {
      expect(() => service.login('synthetic-admin', 'wrong-synthetic-password')).toThrow()
    }
    expect(() => login(service)).toThrow('로그인 시도가 너무 많습니다.')

    vi.setSystemTime(new Date(T0.getTime() + LOGIN_FAILURE_WINDOW_MS))
    expect(login(service)).toMatch(SESSION_TOKEN_PATTERN)
  })
})

function login(service: AdminAuthService): string {
  return service.login('synthetic-admin', 'synthetic-password-0001').token
}
