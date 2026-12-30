import type { SearchResponse } from '@aitube/contracts'
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'
import type { QueryConcurrencyConfig } from '../../common/config/api-config.js'
import { QUERY_CONCURRENCY_CONFIG } from '../../common/config/api-config.module.js'
import { DbWriteError } from '../../common/database/db-write.js'
import { RetryLaterException } from '../../common/http/retry-after.filter.js'
import { ConcurrencyLimiter } from '../../common/util/concurrency-limiter.js'
import { CatalogPublicVideoService } from '../catalog/catalog.service.js'
import {
  PipelineSearchSourceService,
  PipelineSummaryService,
} from '../pipeline/pipeline.service.js'
import {
  EmbedderClient,
  EmbedderRequestError,
  type QueryEmbedding,
} from './client/embedder.client.js'
import {
  buildMetaChunks,
  buildTranscriptChunks,
  type CountPassageTokens,
  type SearchChunkDraft,
} from './domain/search-chunk.js'
import {
  filterKeywordCandidates,
  type KeywordCandidate,
  rankSearchResults,
  toSearchResultItems,
} from './domain/search-result.js'
import { buildQueryTerms } from './domain/search-terms.js'
import { SearchRepository } from './repository/search.repository.js'
import { type IndexedChunk, SearchIndexRepository } from './repository/search-index.repository.js'

/** 강제 재색인 결과 수 */
export interface ReindexCount {
  indexed: number
  total: number
}

/** 대조 주기 한 번에 색인하는 최대 영상 수(백필도 이 속도로 채운다: 영상 하나에 embedder 몇 초) */
const STALE_VIDEO_LIMIT = 5
/** 검색 색인 대조 주기(ROLE=jobs) */
const SEARCH_INDEX_INTERVAL_MS = 60_000
/**
 * /embed 한 번의 청크 수. embedder는 추론을 한 번에 하나만 돌리므로 크게 묶으면 그동안 검색 질의가 기다린다
 * (32×480 요청 약 3초, 8개면 1초 안쪽)
 */
const EMBED_BATCH_SIZE = 8
/** 현재 모델 식별자를 /embed 응답으로 알아내려고 넣는 짧은 문서(색인하지 않는다) */
const MODEL_PROBE_TEXT = 'aitube'
const SEARCH_BUSY_MESSAGE = '검색 요청이 몰리고 있습니다. 잠시 후 다시 시도하세요.'
const MS_PER_SECOND = 1000
/** 백필 한 트랜잭션의 청크 수 */
const TERMS_BACKFILL_BATCH_SIZE = 500

/**
 * 검색 색인: 영상의 현재 원천(전사·요약 리비전, 제목)으로 청크를 만들고 임베딩을 전부 받은 뒤 한 트랜잭션에서 교체한다.
 * embedder·DB가 실패하면 아무것도 쓰지 않는다(이전 색인 유지). jobs 대조 주기와 CLI 강제 재색인이 같은 경로를 쓴다
 */
@Injectable()
export class SearchIndexService {
  readonly #logger = new Logger(SearchIndexService.name)
  readonly #countTokens: CountPassageTokens
  /** 대조 주기 후보 커서: 지난 주기에 고른 마지막 video_id(null이면 처음부터) */
  #staleCursor: string | null = null

  constructor(
    private readonly repository: SearchIndexRepository,
    private readonly sources: PipelineSearchSourceService,
    private readonly embedder: EmbedderClient,
  ) {
    this.#countTokens = (texts) => this.embedder.fetchPassageTokenCounts(texts)
  }

  /**
   * 원천 리비전이나 현재 모델이 색인 기록과 다른 영상을 몇 편 다시 색인한다. 색인한 영상 수.
   * 후보는 지난 주기에 고른 마지막 video_id 뒤에서 고르고, 끝에 닿으면 처음부터 돈다(성공 여부와 관계없이 전진):
   * 늘 실패하는 영상이 앞자리를 차지해도 뒤 영상까지 닿는다. 커서는 메모리에만 두고 재시작하면 처음부터다.
   * 영상별 실패는 경고만 남기고 다음 영상으로 넘어가고, 모델 확인(첫 /embed)이 실패하면 embedder 자체 장애라 주기 전체가 실패한다
   */
  async indexStaleVideos(): Promise<number> {
    const modelId = await this.#fetchModelId()
    let videoIds = await this.#listStaleVideoIds(modelId)
    if (videoIds.length === 0 && this.#staleCursor !== null) {
      this.#staleCursor = null
      videoIds = await this.#listStaleVideoIds(modelId)
    }
    this.#staleCursor = videoIds.at(-1) ?? null
    let indexed = 0
    for (const videoId of videoIds) {
      if (await this.#reindexStaleVideo(videoId, modelId)) indexed += 1
    }
    return indexed
  }

  /** 원천이 있는 모든 영상을 바뀐 것과 관계없이 다시 색인한다(CLI). 실패하면 그 자리에서 멈춘다 */
  async reindexAllVideos(): Promise<ReindexCount> {
    const videoIds = await this.repository.listSourceVideoIds(this.sources.buildSearchSources())
    let indexed = 0
    for (const videoId of videoIds) {
      if (await this.reindexVideo(videoId)) indexed += 1
    }
    return { indexed, total: videoIds.length }
  }

  /** 영상 하나를 지금 원천으로 다시 색인한다. 요약 리비전이 없어 원천이 없으면 false */
  async reindexVideo(videoId: string): Promise<boolean> {
    return this.#indexVideo(videoId, null)
  }

  #listStaleVideoIds(modelId: string): Promise<string[]> {
    return this.repository.listStaleVideoIds(
      this.sources.buildSearchSources(),
      modelId,
      this.#staleCursor,
      STALE_VIDEO_LIMIT,
    )
  }

  /** 대조 주기의 영상 하나. 실패는 경고로 남기고 false */
  async #reindexStaleVideo(videoId: string, cycleModelId: string): Promise<boolean> {
    try {
      return await this.#indexVideo(videoId, cycleModelId)
    } catch (error) {
      this.#logger.warn(`검색 색인 실패(${videoId}): ${formatIndexFailure(error)}`)
      return false
    }
  }

  /**
   * 청크를 만들고 임베딩해 교체한다. 원천 텍스트가 모두 비어 청크가 없으면 청크 0개로 기록만 남겨 다음 주기에 건너뛴다
   * (그때 모델은 주기에서 확인한 값, CLI면 지금 확인한 값)
   */
  async #indexVideo(videoId: string, cycleModelId: string | null): Promise<boolean> {
    const source = await this.sources.findSearchSource(videoId)
    if (source === null) return false
    const drafts = [
      ...(await buildTranscriptChunks(source.segments, this.#countTokens)),
      ...(await buildMetaChunks(source.title, source.summary, this.#countTokens)),
    ]
    const embedded = await this.#embedChunks(drafts)
    const modelId = embedded.modelId ?? cycleModelId ?? (await this.#fetchModelId())
    await this.repository.replaceVideoIndex(
      {
        videoId,
        transcriptRevisionId: source.transcriptRevisionId,
        summaryRevisionId: source.summaryRevisionId,
        modelId,
        indexedAt: new Date(),
      },
      embedded.indexed,
    )
    return true
  }

  async #fetchModelId(): Promise<string> {
    const { model } = await this.embedder.fetchPassageEmbeddings([MODEL_PROBE_TEXT])
    return model
  }

  /**
   * 청크를 묶음으로 임베딩한다. 도중에 embedder가 다른 모델로 바뀌면(배포) 섞어 쓰지 않고 실패로 끝낸다.
   * 청크가 없으면 부르지 않으므로 modelId는 null
   */
  async #embedChunks(
    drafts: readonly SearchChunkDraft[],
  ): Promise<{ modelId: string | null; indexed: IndexedChunk[] }> {
    let modelId: string | null = null
    const indexed: IndexedChunk[] = []
    for (let offset = 0; offset < drafts.length; offset += EMBED_BATCH_SIZE) {
      const batch = drafts.slice(offset, offset + EMBED_BATCH_SIZE)
      const { model, items } = await this.embedder.fetchPassageEmbeddings(
        batch.map(({ text }) => text),
      )
      if (modelId !== null && model !== modelId) {
        throw new EmbedderRequestError('embedder 모델이 색인 도중 바뀜')
      }
      modelId = model
      for (const [index, draft] of batch.entries()) {
        indexed.push({
          ...draft,
          tokenCount: items[index].tokens,
          embedding: items[index].embedding,
        })
      }
    }
    return { modelId, indexed }
  }
}

/**
 * 글자 검색 낱말 백필(CLI search:backfill-terms): 저장된 청크 글로 chunk_terms를 채운다. embedder를 부르지 않고, 이미 있는 낱말은
 * 덮어써 다시 실행해도 결과가 같다. 새 색인은 교체 트랜잭션이 낱말을 함께 쓰므로 이 명령은 도입 전 청크용이다
 */
@Injectable()
export class SearchTermsBackfillService {
  constructor(private readonly repository: SearchIndexRepository) {}

  /** 낱말을 쓴 청크 수 */
  async backfillChunkTerms(): Promise<number> {
    let written = 0
    let afterChunkId = 0
    for (;;) {
      const batch = await this.repository.rewriteChunkTermsAfter(
        afterChunkId,
        TERMS_BACKFILL_BATCH_SIZE,
      )
      if (batch === null) return written
      written += batch.written
      afterChunkId = batch.lastChunkId
    }
  }
}

/**
 * 공개 하이브리드 검색(ROLE=api): 질의 벡터 Top-N과 2-gram 글자 Top-N을 RRF로 합쳐 영상 단위로 답한다.
 * 공개 피드에 보이는 영상만 후보가 된다(공개 영상 ID를 요청마다 한 번 읽어 두 후보 조회에 넘긴다, 0개면 조회 없이 빈 결과).
 * embedder가 실패하거나 시간 안에 답하지 않으면 글자 검색만으로 답한다(mode keyword).
 * 벡터 후보가 없으면 주제 밖 질의로 보고 글자 후보도 커버리지 컷오프로 거른다(filterKeywordCandidates)
 */
@Injectable()
export class SearchService {
  readonly #logger = new Logger(SearchService.name)
  readonly #limiter: ConcurrencyLimiter
  /** 대기 시간을 넘겨 거절된 요청이 다시 올 때쯤이면 지금 대기열이 빠져 있다 */
  readonly #retryAfterSeconds: number

  constructor(
    private readonly repository: SearchRepository,
    private readonly embedder: EmbedderClient,
    private readonly summaries: PipelineSummaryService,
    private readonly publicVideos: CatalogPublicVideoService,
    @Inject(QUERY_CONCURRENCY_CONFIG) concurrency: QueryConcurrencyConfig,
  ) {
    this.#limiter = new ConcurrencyLimiter(concurrency)
    this.#retryAfterSeconds = Math.ceil(concurrency.queueTimeoutMs / MS_PER_SECOND)
  }

  /**
   * 서버 CPU가 한계라 동시 실행 수를 묶는다: 넘친 요청은 짧게 기다리고, 대기열이 찼거나 오래 기다리면 503으로 바로 돌려보내
   * 받아들인 요청이 SLO 안에서 끝나게 한다. 자리는 질의 검증(400)이 끝난 뒤 잡고, 실행이 끝나면(성공·실패 모두) 돌려준다
   */
  async getSearchResultList(query: string): Promise<SearchResponse> {
    const release = await this.#limiter.acquire()
    if (release === null)
      throw new RetryLaterException(SEARCH_BUSY_MESSAGE, this.#retryAfterSeconds)
    try {
      return await this.#search(query)
    } finally {
      release()
    }
  }

  async #search(query: string): Promise<SearchResponse> {
    // 공개 영상 ID 읽기와 글자 후보 조회는 질의 임베딩을 기다리지 않는다(함께 시작해 한쪽 실패가 처리되지 않은 채 남지 않게 Promise.all).
    // 공개 여부는 요청 시작 때 읽은 이 목록 기준이고, 요청 도중의 공개 해제는 다음 요청부터 반영된다
    const [{ publicVideoIds, keywordCandidates }, queryEmbedding] = await Promise.all([
      this.#findPublicKeywordCandidates(query),
      this.#embedQuery(query),
    ])
    const mode = queryEmbedding === null ? 'keyword' : 'hybrid'
    if (publicVideoIds.length === 0) return { query, mode, results: [] }
    const vectorCandidates =
      queryEmbedding === null
        ? null
        : await this.repository.findVectorCandidates(
            queryEmbedding.embedding,
            queryEmbedding.model,
            publicVideoIds,
          )
    const ranked = rankSearchResults(
      query,
      vectorCandidates ?? [],
      filterKeywordCandidates(keywordCandidates, vectorCandidates),
    )
    const videos = await this.summaries.findCollectedVideos(ranked.map(({ videoId }) => videoId))
    return { query, mode, results: toSearchResultItems(ranked, videos) }
  }

  /** 공개 영상 ID를 읽고 그 영상들의 글자 후보를 고른다. 공개 영상이 없으면 글자 후보를 조회하지 않는다 */
  async #findPublicKeywordCandidates(
    query: string,
  ): Promise<{ publicVideoIds: string[]; keywordCandidates: KeywordCandidate[] }> {
    const publicVideoIds = await this.publicVideos.findPublicVideoIds()
    const keywordCandidates =
      publicVideoIds.length === 0
        ? []
        : await this.repository.findKeywordCandidates(query, buildQueryTerms(query), publicVideoIds)
    return { publicVideoIds, keywordCandidates }
  }

  async #embedQuery(query: string): Promise<QueryEmbedding | null> {
    try {
      return await this.embedder.fetchQueryEmbedding(query)
    } catch (error) {
      if (!(error instanceof EmbedderRequestError)) throw error
      this.#logger.warn(`검색 질의 임베딩 실패, 글자 검색만 사용: ${error.message}`)
      return null
    }
  }
}

/**
 * 검색 색인 대조 실행기(ROLE=jobs): SEARCH_INDEX_INTERVAL_MS마다 indexStaleVideos를 부른다. 처음 배포하면 기존 영상을 이 경로로
 * 채운다(백필). 실패한 주기는 로그만 남기고 다음 주기에 같은 영상을 다시 고른다. 종료 때 진행 중 주기를 기다린다
 */
@Injectable()
export class SearchIndexSchedulerService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  readonly #logger = new Logger(SearchIndexSchedulerService.name)
  #timer: NodeJS.Timeout | undefined
  #inFlight: Promise<void> | undefined
  #isStopped = false

  constructor(private readonly index: SearchIndexService) {}

  onApplicationBootstrap(): void {
    this.#schedule(0)
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#isStopped = true
    clearTimeout(this.#timer)
    await this.#inFlight
  }

  #schedule(delayMs: number): void {
    if (this.#isStopped) return
    this.#timer = setTimeout(() => {
      this.#inFlight = this.#runOnce().then(() => {
        this.#inFlight = undefined
        this.#schedule(SEARCH_INDEX_INTERVAL_MS)
      })
    }, delayMs)
  }

  async #runOnce(): Promise<void> {
    try {
      const indexed = await this.index.indexStaleVideos()
      if (indexed > 0) this.#logger.log(`검색 색인 ${indexed}편`)
    } catch (error) {
      this.#logger.warn(`검색 색인 주기 실패: ${formatIndexFailure(error)}`)
    }
  }
}

/** 로그·CLI에 남겨도 안전한 색인 실패 메시지(각 계층이 정제한 메시지만, 그 밖은 내용을 싣지 않는다) */
function formatIndexFailure(error: unknown): string {
  return error instanceof EmbedderRequestError || error instanceof DbWriteError
    ? error.message
    : '알 수 없는 오류'
}
