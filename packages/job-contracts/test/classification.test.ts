import { describe, expect, it } from 'vitest'
import { jobResultSchemas } from '../src/index.js'

const result = {
  model: 'example/gemma:12b',
  promptVersion: 'test-v1',
  category: 'DEV',
  runnerUp: null,
  confidence: 'mid',
  reason: '에이전트 검증 방법을 다룬다.',
  attempts: 1,
}

describe('classify 완료 결과 계약', () => {
  it('분류와 버전 및 시도 횟수를 가진 결과를 받는다', () => {
    expect(jobResultSchemas.classify.parse(result)).toEqual(result)
  })

  it.each([
    ['등록되지 않은 분류', { category: 'OTHER' }],
    ['주 분류와 같은 2순위', { runnerUp: result.category }],
  ])('%s는 거절한다', (_label, changes) => {
    expect(jobResultSchemas.classify.safeParse({ ...result, ...changes }).success).toBe(false)
  })
})
