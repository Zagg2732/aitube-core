// OpsAuthGuard(운영 API /ops/* Bearer 토큰) 단위 테스트: 헤더 없음·틀린 토큰·설정 비어 있음은 401과 WWW-Authenticate,
// 맞으면 통과하고 소비자 n8n을 올린다. 결과와 무관하게 no-store. 합성 토큰만 쓴다.
import type { ExecutionContext } from '@nestjs/common'
import { UnauthorizedException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'
import { OpsAuthGuard, type OpsRequest } from '../../../src/modules/ops/guard/ops-auth.guard.js'

const TOKEN = 'synthetic-automation-token-0000000001'

describe('운영 API 가드(OpsAuthGuard)', () => {
  it('설정 토큰과 같은 Bearer면 통과하고 소비자를 n8n으로 덮어쓰며 no-store를 붙인다', () => {
    const call = callGuard(TOKEN, `Bearer ${TOKEN}`, 'spoofed')

    expect(call.result).toBe(true)
    expect(call.request.opsConsumer).toBe('n8n')
    expect(call.headers).toEqual({ 'Cache-Control': 'no-store' })
  })

  it.each([
    ['헤더 없음', TOKEN, undefined],
    ['틀린 토큰', TOKEN, 'Bearer synthetic-automation-token-0000000002'],
    ['Bearer 형식 아님', TOKEN, TOKEN],
    ['설정 비어 있음', null, `Bearer ${TOKEN}`],
  ])('%s → 401, WWW-Authenticate: Bearer, no-store, 소비자 없음', (_label, configured, header) => {
    const call = callGuard(configured, header, 'spoofed')

    expect(call.result).toBeInstanceOf(UnauthorizedException)
    expect(call.request.opsConsumer).toBeUndefined()
    expect(call.headers).toEqual({ 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Bearer' })
  })
})

/** 가짜 HTTP 컨텍스트로 가드를 한 번 부른다. 클라이언트가 미리 넣은 소비자 값(spoofed)은 지워져야 한다 */
function callGuard(configured: string | null, authorization: string | undefined, spoofed: string) {
  const headers: Record<string, string> = {}
  const request = { headers: { authorization }, opsConsumer: spoofed } as OpsRequest
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ setHeader: (name: string, value: string) => (headers[name] = value) }),
    }),
  } as unknown as ExecutionContext
  let result: unknown
  try {
    result = new OpsAuthGuard({ token: configured }).canActivate(context)
  } catch (error) {
    result = error
  }
  return { result, request, headers }
}
