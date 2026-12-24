// 업무 흐름(모델 설정의 접두사·토큰 한도를 쓴다): 접두사 붙이기 → 토큰 한도 판정(절단 없음) → 추론. 추론은 한 번에 하나만 돌리고 대기 수를 제한한다.
import type { EmbeddingModel } from './client/embedding-model.client.js'
import { MAX_PENDING_REQUESTS, type TextKind } from './domain/embedding-limits.js'

export interface EmbeddingItem {
  readonly tokens: number
  readonly embedding: number[]
}

export interface EmbeddingResult {
  readonly model: string
  readonly dimensions: number
  readonly items: EmbeddingItem[]
}

export interface TokenCountResult {
  readonly items: { readonly tokens: number }[]
}

/** 토큰 상한을 넘은 첫 항목(입력 순서 기준 index) */
export class TokenLimitExceededError extends Error {
  constructor(
    readonly index: number,
    readonly tokens: number,
    readonly limit: number,
  ) {
    super('token-limit-exceeded')
  }
}

/** 모델 로드 전이거나 대기열이 찼다(호출자는 잠시 뒤 다시 보낸다) */
export class EmbedderUnavailableError extends Error {
  constructor(readonly reason: 'model-loading' | 'busy') {
    super(reason)
  }
}

export class EmbeddingService {
  #model: EmbeddingModel | null = null
  #queue: Promise<unknown> = Promise.resolve()
  #pending = 0

  get isReady(): boolean {
    return this.#model !== null
  }

  /** 모델 로드가 끝나면 한 번 부른다. 그 전 요청은 503 */
  markModelAsLoaded(model: EmbeddingModel): void {
    this.#model = model
  }

  /** 각 텍스트의 토큰 수(접두사·특수 토큰 포함)만 센다. 한도는 판정하지 않는다(청킹이 한도 안으로 자를 때 쓴다) */
  countTokens(kind: TextKind, texts: readonly string[]): TokenCountResult {
    const model = this.#getModelOrThrow()
    const counts = model.countTokens(texts.map((text) => model.settings.prefixes[kind] + text))
    return { items: counts.map((tokens) => ({ tokens })) }
  }

  /** 한도를 넘는 항목이 하나라도 있으면 추론 없이 거절한다 */
  async embed(kind: TextKind, texts: readonly string[]): Promise<EmbeddingResult> {
    const model = this.#getModelOrThrow()
    const prefixed = texts.map((text) => model.settings.prefixes[kind] + text)
    const counts = model.countTokens(prefixed)
    const limit = model.settings.maxTokens[kind]
    const overIndex = counts.findIndex((tokens) => tokens > limit)
    if (overIndex >= 0) {
      throw new TokenLimitExceededError(overIndex, counts[overIndex], limit)
    }
    const embeddings = await this.#runExclusive(() => model.embed(prefixed))
    return {
      model: model.id,
      dimensions: model.settings.dimensions,
      items: embeddings.map((embedding, index) => ({ tokens: counts[index], embedding })),
    }
  }

  #getModelOrThrow(): EmbeddingModel {
    if (this.#model === null) {
      throw new EmbedderUnavailableError('model-loading')
    }
    return this.#model
  }

  /** 앞선 추론이 끝난 뒤에 돈다. 진행 중을 포함한 요청 수가 상한이면 기다리지 않고 거절한다 */
  async #runExclusive(run: () => Promise<number[][]>): Promise<number[][]> {
    if (this.#pending >= MAX_PENDING_REQUESTS) {
      throw new EmbedderUnavailableError('busy')
    }
    this.#pending += 1
    const result = this.#queue.then(run)
    this.#queue = result.catch(() => {})
    try {
      return await result
    } finally {
      this.#pending -= 1
    }
  }
}
