import assert from 'node:assert/strict'

let attempt = 0
globalThis.fetch = async (url, options) => {
  assert.equal(new URL(url).origin, 'http://localhost:11434')
  if (new URL(url).pathname === '/api/tags') {
    return Response.json({ models: [{ name: 'classify-fixture:1' }] })
  }

  assert.equal(new URL(url).pathname, '/api/chat')
  assert.equal(options.method, 'POST')
  const { model, messages, format, options: generation, think, stream } = JSON.parse(options.body)
  assert.equal(model, 'classify-fixture:1')
  assert.equal(generation.temperature, 0)
  assert.equal(think, false)
  assert.equal(stream, false)
  assert.deepEqual(format.required, ['category', 'runnerUp', 'confidence', 'reason'])
  assert.deepEqual(
    messages.map(({ role }) => role),
    ['system', 'user'],
  )
  const fixed = messages[0].content.indexOf('Using Claude Opus 5.5 as your daily driver')
  const admin = messages[0].content.indexOf('「합성 관리자 예시」 → WORK')
  assert.ok(fixed >= 0 && admin > fixed)
  assert.ok(messages[1].content.includes('합성 핵심 포인트'))

  attempt += 1
  const decision = {
    category: 'DEV',
    runnerUp: 'WORK',
    confidence: 'mid',
    reason: '에이전트 구현 흐름을 실습한다.',
  }
  if (attempt <= Number(process.env.OLLAMA_FIXTURE_INVALID_ATTEMPTS)) {
    decision.runnerUp = decision.category
  }
  return Response.json({ message: { content: JSON.stringify(decision) } })
}
