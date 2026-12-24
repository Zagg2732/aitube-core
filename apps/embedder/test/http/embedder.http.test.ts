// 실제 모델(scripts/fetch-model.mjs가 받은 고정 revision)로 embedder HTTP 계약을 확인한다. pretest가 모델을 받아 둔다.

import { readFileSync } from 'node:fs'
import { type AddressInfo, connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { pino } from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type EmbedderApp, startEmbedder } from '../../src/app.js'
import {
  type EmbeddingModel,
  loadEmbeddingModel,
} from '../../src/modules/embedding/client/embedding-model.client.js'

type EmbedResponse = {
  model: string
  dimensions: number
  items: { tokens: number; embedding: number[] }[]
}

const MODEL_DIR = fileURLToPath(new URL('../../models/', import.meta.url))
// 기대값도 모델 설정 한 곳(model-manifest.json)에서 읽는다
const MANIFEST = JSON.parse(
  readFileSync(new URL('../../model-manifest.json', import.meta.url), 'utf8'),
) as {
  repository: string
  revision: string
  dtype: string
  dimensions: number
  maxTokens: { query: number; passage: number }
}

let app: EmbedderApp
let baseUrl: string
let realModel: EmbeddingModel
let releaseModel: (model: EmbeddingModel) => void

// 시험은 파일 안 순서대로 돈다: 첫 describe가 로드 전 상태를 본 뒤 실제 모델을 넘긴다
beforeAll(async () => {
  realModel = await loadEmbeddingModel(MODEL_DIR)
  const gate = new Promise<EmbeddingModel>((resolve) => {
    releaseModel = resolve
  })
  app = await startEmbedder(
    { host: '127.0.0.1', port: 0, modelDir: MODEL_DIR },
    pino({ enabled: false }),
    () => gate,
  )
  baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => app.server.close(resolve))
})

function post(path: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function embed(kind: 'query' | 'passage', texts: string[]): Promise<EmbedResponse> {
  const response = await post('/embed', { kind, texts })
  expect(response.status).toBe(200)
  return (await response.json()) as EmbedResponse
}

function dot(left: number[], right: number[]): number {
  return left.reduce((sum, value, index) => sum + value * right[index], 0)
}

/** URL 파서가 던지는 요청 대상을 날것 그대로 보내고 응답 상태 줄만 받는다(fetch는 이런 대상을 만들지 못한다) */
function sendRawRequestLine(target: string): Promise<string> {
  const { port } = app.server.address() as AddressInfo
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      socket.write(`GET ${target} HTTP/1.1\r\nHost: embedder\r\nConnection: close\r\n\r\n`)
    })
    let received = ''
    socket.on('data', (chunk) => {
      received += chunk
    })
    socket.on('end', () => resolve(received.split('\r\n')[0]))
    socket.on('error', reject)
  })
}

/** '가'는 한 단어가 토큰 하나라 접두사·특수 토큰 몫을 /tokenize로 재고 원하는 토큰 수의 텍스트를 만든다 */
async function textWithTokens(kind: 'query' | 'passage', tokens: number): Promise<string> {
  const response = await post('/tokenize', { kind, texts: ['가'] })
  const [{ tokens: single }] = ((await response.json()) as { items: { tokens: number }[] }).items
  return Array(tokens - single + 1)
    .fill('가')
    .join(' ')
}

describe('모델 로드 전', () => {
  it('health와 추론 요청은 503이다', async () => {
    expect((await fetch(`${baseUrl}/health`)).status).toBe(503)
    const response = await post('/embed', { kind: 'query', texts: ['안녕'] })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'model-loading' })
    releaseModel(realModel)
    await app.modelLoaded
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200)
  })
})

describe('POST /embed', () => {
  it('384차원 L2 정규화 벡터와 토큰 수를 돌려준다', async () => {
    const result = await embed('passage', ['고양이는 낮잠을 좋아한다', 'The cat likes naps'])
    expect(MANIFEST.dimensions).toBe(384)
    expect(result.dimensions).toBe(MANIFEST.dimensions)
    expect(result.model).toBe(`${MANIFEST.repository}@${MANIFEST.revision}:${MANIFEST.dtype}`)
    for (const item of result.items) {
      expect(item.embedding).toHaveLength(MANIFEST.dimensions)
      expect(Math.sqrt(dot(item.embedding, item.embedding))).toBeCloseTo(1, 4)
      expect(item.tokens).toBeGreaterThan(2)
    }
  })

  it('같은 텍스트라도 query와 passage 접두사가 달라 벡터·토큰 수가 다르다', async () => {
    const text = '서울의 오늘 날씨'
    const [query] = (await embed('query', [text])).items
    const [passage] = (await embed('passage', [text])).items
    expect(dot(query.embedding, passage.embedding)).toBeLessThan(0.999)
    expect(query.tokens).not.toBe(passage.tokens)
  })

  it('의미가 가까운 한국어 문장이 무관한 문장보다 질의와 cosine이 크다', async () => {
    const [query] = (await embed('query', ['고양이 사료 추천'])).items
    const [near, far] = (
      await embed('passage', [
        '고양이에게 먹이기 좋은 사료를 골라 봤습니다',
        '오늘 코스피가 2% 넘게 하락했다',
      ])
    ).items
    expect(dot(query.embedding, near.embedding)).toBeGreaterThan(
      dot(query.embedding, far.embedding),
    )
  })

  it.each([
    ['query', MANIFEST.maxTokens.query],
    ['passage', MANIFEST.maxTokens.passage],
  ] as const)(
    '%s 토큰 한도 %i는 통과하고 1 넘으면 절단 없이 422(항목 index)',
    async (kind, limit) => {
      const atLimit = await textWithTokens(kind, limit)
      const overLimit = await textWithTokens(kind, limit + 1)
      expect((await embed(kind, [atLimit])).items[0].tokens).toBe(limit)
      const response = await post('/embed', { kind, texts: ['짧은 문장', overLimit] })
      expect(response.status).toBe(422)
      expect(await response.json()).toEqual({
        error: 'token-limit-exceeded',
        index: 1,
        tokens: limit + 1,
        limit,
      })
    },
  )

  it.each([
    ['빈 배열', { kind: 'query', texts: [] }],
    ['빈 문자열', { kind: 'query', texts: [''] }],
    ['개수 상한(32) 초과', { kind: 'passage', texts: Array(33).fill('가') }],
    ['글자 수 상한(8192) 초과', { kind: 'passage', texts: ['가'.repeat(8193)] }],
    ['알 수 없는 kind', { kind: 'document', texts: ['가'] }],
  ])('%s는 400이다', async (_label, body) => {
    const response = await post('/embed', body)
    expect(response.status).toBe(400)
    expect(((await response.json()) as { error: string }).error).toBe('invalid-request')
  })
})

describe('요청 대상', () => {
  it('URL로 해석되지 않는 요청 대상도 404로 끝나고 서버는 다음 요청을 받는다', async () => {
    expect(await sendRawRequestLine('http://%')).toBe('HTTP/1.1 404 Not Found')
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200)
  })
})

describe('POST /tokenize', () => {
  it('임베딩 없이 접두사·특수 토큰을 포함한 토큰 수만 돌려준다', async () => {
    const response = await post('/tokenize', { kind: 'passage', texts: ['가 가 가'] })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: { tokens: number }[] }
    const [{ tokens }] = (await embed('passage', ['가 가 가'])).items
    expect(body).toEqual({ items: [{ tokens }] })
  })
})
