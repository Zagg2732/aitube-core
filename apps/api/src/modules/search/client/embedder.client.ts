// 임베딩 서비스(apps/embedder) HTTP 클라이언트: passage 토큰 수(/tokenize)와 임베딩(/embed). 응답은 신뢰 경계라 여기서 한 번 검사한다.
// 재시도하지 않는다(검색 색인 주기가 다음 회차에 같은 영상을 다시 고른다).
import { Inject, Injectable } from '@nestjs/common'
import type { EmbedderConfig } from '../../../common/config/api-config.js'
import { EMBEDDER_CONFIG } from '../../../common/config/api-config.module.js'
import { EMBEDDING_DIMENSIONS } from '../schema/search.schema.js'

/** /embed 응답: 모델 식별자(<repository>@<revision>:<dtype>)와 입력 순서의 항목 */
export interface PassageEmbeddings {
  model: string
  items: PassageEmbedding[]
}

export interface PassageEmbedding {
  tokens: number
  embedding: number[]
}

type JsonRecord = Record<string, unknown>

/**
 * 요청 한 번의 시간 상한. embedder는 추론을 한 번에 하나만 돌리고 실행 포함 8건까지 받는다(대기 7 × 32×480 요청 약 3초).
 * 색인 요청이 그 대기 끝에 놓여도 끝나게 둔다
 */
const EMBEDDER_TIMEOUT_MS = 30_000
const JSON_HEADERS = { 'content-type': 'application/json' }

/** embedder 호출 실패(네트워크·시간 초과·HTTP 오류·응답 계약 위반). 메시지에 요청 본문·주소를 싣지 않는다 */
export class EmbedderRequestError extends Error {}

@Injectable()
export class EmbedderClient {
  constructor(@Inject(EMBEDDER_CONFIG) private readonly config: EmbedderConfig) {}

  async fetchPassageTokenCounts(texts: string[]): Promise<number[]> {
    const body = await this.#post('/tokenize', texts)
    const items = readItems(body, texts.length)
    return items.map((item) => readTokenCount(item))
  }

  async fetchPassageEmbeddings(texts: string[]): Promise<PassageEmbeddings> {
    const body = await this.#post('/embed', texts)
    if (typeof body.model !== 'string' || body.model === '') throw contractError('model')
    if (body.dimensions !== EMBEDDING_DIMENSIONS) throw contractError('dimensions')
    const items = readItems(body, texts.length).map((item) => ({
      tokens: readTokenCount(item),
      embedding: readEmbedding(item),
    }))
    return { model: body.model, items }
  }

  async #post(path: string, texts: string[]): Promise<JsonRecord> {
    let response: Response
    try {
      response = await fetch(`${this.config.url}${path}`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ kind: 'passage', texts }),
        signal: AbortSignal.timeout(EMBEDDER_TIMEOUT_MS),
      })
    } catch (error) {
      const reason =
        error instanceof DOMException && error.name === 'TimeoutError' ? '시간 초과' : '연결 실패'
      throw new EmbedderRequestError(`embedder ${path} ${reason}`)
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new EmbedderRequestError(`embedder ${path} 응답 ${response.status}`)
    }
    const body: unknown = await response.json().catch(() => null)
    if (typeof body !== 'object' || body === null) throw contractError('본문')
    return body as JsonRecord
  }
}

function readItems(body: JsonRecord, expectedLength: number): JsonRecord[] {
  const { items } = body
  if (!Array.isArray(items) || items.length !== expectedLength) throw contractError('items')
  return items.map((item: unknown) => {
    if (typeof item !== 'object' || item === null) throw contractError('items')
    return item as JsonRecord
  })
}

function readTokenCount(item: JsonRecord): number {
  const { tokens } = item
  if (!Number.isInteger(tokens) || (tokens as number) < 1) throw contractError('tokens')
  return tokens as number
}

function readEmbedding(item: JsonRecord): number[] {
  const { embedding } = item
  const isVector =
    Array.isArray(embedding) &&
    embedding.length === EMBEDDING_DIMENSIONS &&
    embedding.every((value) => Number.isFinite(value))
  if (!isVector) throw contractError('embedding')
  return embedding as number[]
}

function contractError(field: string): EmbedderRequestError {
  return new EmbedderRequestError(`embedder 응답 계약 위반(${field})`)
}
