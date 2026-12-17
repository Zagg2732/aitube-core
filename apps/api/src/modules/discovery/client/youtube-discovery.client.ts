import type { DiscoverySearchRequest, RecentVideo } from '@aitube/contracts'
import {
  parseIsoDuration,
  type UploadEntry,
  type VideoFacts,
} from '../domain/channel-collection.js'
import type { ChannelReference } from '../domain/channel-reference.js'
import type {
  YouTubeChannel,
  YouTubePlaylistItem,
  YouTubeSearchItem,
  YouTubeVideo,
} from './youtube.types.js'

/** list 응답 원형(가공 전 본문 전체). 다음 페이지가 있으면 nextPageToken */
export interface YouTubeListResponse<T> {
  items: T[]
  nextPageToken?: string
}

/**
 * 원본 저장을 마친 응답 + 그 원본 문서의 fetchedAt(요청 시작 시각).
 * 가공 데이터의 last_fetched_at에 이 값을 그대로 써서 PG 행과 Mongo 원본을 같은 시각으로 대응시킨다.
 */
interface FetchedResponse<T> {
  data: T
  fetchedAt: Date
}

export type FetchedList<T> = FetchedResponse<YouTubeListResponse<T>>

interface FetchedChannel {
  channel: YouTubeChannel | null
  fetchedAt: Date
}

/** 가공 전 원본 응답 1건. API 키와 요청·응답 헤더는 담지 않는다(body의 키 문자열은 [REDACTED]). */
export interface RawLogEntry {
  resource: string
  params: Record<string, string>
  status: number
  ok: boolean
  body: unknown
  /** 응답 헤더는 받았지만 본문을 읽지 못한 경우의 사유(키 치환). 이때 body는 null, ok는 false. */
  bodyReadError?: string
  fetchedAt: Date
  durationMs: number
}

/** 원본 응답 저장소. reject하면 클라이언트는 결과를 돌려주지 않는다(fail-closed). */
export interface RawLogSink {
  save(entry: RawLogEntry): Promise<void>
}

/**
 * 명령 실행 시점에 API 키로 클라이언트를 만드는 팩토리(DI 토큰 YOUTUBE_CLIENT_FACTORY).
 * 키는 HTTP 부팅에 필요 없으므로 provider 생성 때가 아니라 수집 명령이 시작할 때 읽는다. 테스트는 가짜로 바꾼다.
 */
export type YouTubeClientFactory = (
  apiKey: string,
  sink: RawLogSink,
) => Pick<
  YouTubeDiscoveryClient,
  | 'searchChannels'
  | 'getChannels'
  | 'findChannel'
  | 'getRecentUploads'
  | 'listUploadsPage'
  | 'getVideos'
>

type JsonRecord = Record<string, unknown>

export const YOUTUBE_CLIENT_FACTORY = Symbol('YOUTUBE_CLIENT_FACTORY')

const BASE_URL = 'https://www.googleapis.com/youtube/v3'
const CHANNEL_PARTS = 'snippet,statistics,contentDetails'
/** search.list·channels.list 한 페이지 최대 건수 */
const SEARCH_PAGE_SIZE = '50'
/** 최근 업로드는 1페이지 10편만 본다 */
const RECENT_UPLOADS_PAGE_SIZE = '10'
/** 승인 채널 수집: playlistItems.list·videos.list 한 번의 최대 건수 */
const COLLECTION_PAGE_SIZE = '50'
/** 헤더 값으로 보낼 수 있는 키 형식(보이는 ASCII). 어긋나면 키 원문 없이 시작 단계에서 거절한다. */
const API_KEY_FORMAT = /^[\x21-\x7E]+$/
const REDACTED = '[REDACTED]'
const QUOTA_EXCEEDED_STATUS = 403
const BAD_REQUEST_STATUS = 400
const UNTITLED_VIDEO = '(제목 없음)'

/** 403 quotaExceeded. 호출 측이 즉시 중단할지 판단할 수 있게 구분한다. */
export class YouTubeQuotaExceededError extends Error {}

export class YouTubePageTokenExpiredError extends Error {}

/** 원본 저장 실패. 호출 측이 API 오류와 구분해 즉시 중단할 수 있게 한다. */
export class RawLogSaveError extends Error {}

/**
 * 응답 본문을 읽지 못해 원본을 온전히 남길 수 없음. 실패 기록 저장 성공 여부와 무관하게 던진다.
 * RawLogSaveError를 상속하므로 호출 측의 같은 중단 조건(instanceof RawLogSaveError)에 걸린다.
 */
export class RawLogIncompleteError extends RawLogSaveError {}

/**
 * YouTube Data API v3 live 호출(search.list·channels.list·playlistItems.list·videos.list). 재시도 없이 실패 즉시 throw한다.
 * API 키는 X-goog-api-key 헤더로만 보내며 URL·오류 메시지·원본 로그에 싣지 않는다.
 * 검색 페이지 토큰은 만료될 수 있으므로 원본 로그에서도 가린다.
 * 모든 응답(성공·실패)을 가공 전에 sink에 저장하고, 저장이 끝난 뒤에만 결과를 돌려준다.
 */
export class YouTubeDiscoveryClient {
  readonly #apiKey: string
  readonly #sink: RawLogSink
  readonly #fetchImpl: typeof fetch

  constructor(apiKey: string, sink: RawLogSink, fetchImpl: typeof fetch = fetch) {
    if (!API_KEY_FORMAT.test(apiKey)) {
      throw new Error(
        'YouTube API 키 형식이 올바르지 않습니다(공백·제어문자·비ASCII 불가, 값은 출력하지 않음).',
      )
    }
    this.#apiKey = apiKey
    this.#sink = sink
    this.#fetchImpl = fetchImpl
  }

  /** 1페이지(최대 50건)만 가져온다. nextPageToken은 따라가지 않는다. */
  searchChannels({
    query,
    order,
    regionCode,
    relevanceLanguage,
    topicId,
    pageToken,
  }: DiscoverySearchRequest): Promise<FetchedList<YouTubeSearchItem>> {
    return this.#get('search', {
      part: 'snippet',
      type: 'channel',
      order,
      regionCode,
      relevanceLanguage,
      ...(topicId === null ? {} : { topicId }),
      ...(pageToken === undefined ? {} : { pageToken }),
      maxResults: SEARCH_PAGE_SIZE,
      q: query,
    })
  }

  /** 검색 1페이지의 채널 ID(최대 50개)를 1회 호출로 조회한다. */
  getChannels(ids: readonly string[]): Promise<FetchedList<YouTubeChannel>> {
    return this.#get('channels', { part: CHANNEL_PARTS, id: ids.join(',') })
  }

  async findChannel(reference: ChannelReference): Promise<FetchedChannel> {
    const { data, fetchedAt } = await this.#get<{ items?: YouTubeChannel[] }>('channels', {
      part: CHANNEL_PARTS,
      ...reference,
    })
    return { channel: data.items?.[0] ?? null, fetchedAt }
  }

  /** 업로드 재생목록의 최근 10편 1페이지만 가져온다. nextPageToken은 따라가지 않는다. */
  getRecentUploads(playlistId: string): Promise<FetchedList<YouTubePlaylistItem>> {
    return this.#get('playlistItems', {
      part: 'id,snippet,contentDetails,status',
      playlistId,
      maxResults: RECENT_UPLOADS_PAGE_SIZE,
    })
  }

  /** 승인 채널 수집: 업로드 재생목록 한 페이지(최대 50편, 최신순). 다음 페이지는 pageToken으로 */
  listUploadsPage(
    playlistId: string,
    pageToken?: string,
  ): Promise<FetchedList<YouTubePlaylistItem>> {
    return this.#get('playlistItems', {
      part: 'snippet,contentDetails',
      playlistId,
      maxResults: COLLECTION_PAGE_SIZE,
      ...(pageToken === undefined ? {} : { pageToken }),
    })
  }

  /** 승인 채널 수집: 영상 상세(길이·방송 상태) 최대 50편을 1회 호출로. 삭제·비공개 영상은 응답에 없다 */
  getVideos(ids: readonly string[]): Promise<FetchedList<YouTubeVideo>> {
    return this.#get('videos', {
      part: 'snippet,contentDetails',
      id: ids.join(','),
      maxResults: COLLECTION_PAGE_SIZE,
    })
  }

  async #get<T>(resource: string, params: Record<string, string>): Promise<FetchedResponse<T>> {
    const url = new URL(`${BASE_URL}/${resource}`)
    url.search = new URLSearchParams(params).toString()
    const startedAt = performance.now()
    const fetchedAt = new Date()
    const searchPageToken = resource === 'search' ? params.pageToken : undefined
    const requestSecrets = searchPageToken ? [this.#apiKey, searchPageToken] : [this.#apiKey]
    const redactedParams = redactDeep(params, requestSecrets) as Record<string, string>
    // 요청 단계(헤더 생성·네트워크) 오류는 키 원문이 섞일 수 있어 치환한 메시지로 새로 만든다(cause 없음).
    // 응답이 없으므로 저장할 원본도 없다.
    let response: Response
    try {
      response = await this.#fetchImpl(url, { headers: { 'X-goog-api-key': this.#apiKey } })
    } catch (error) {
      throw new Error(
        `YouTube ${resource}.list 요청 실패(요청 단계): ${redact(readErrorMessage(error), requestSecrets)}`,
      )
    }

    // 본문 읽기 실패: 받은 정보만으로 기록을 시도한 뒤, 저장 성공 여부와 무관하게 수집을 중단시킨다.
    let text: string
    try {
      text = await response.text()
    } catch (error) {
      const reason = redact(readErrorMessage(error), requestSecrets)
      const saveFailure = await this.#save(
        {
          resource,
          params: redactedParams,
          status: response.status,
          ok: false,
          body: null,
          bodyReadError: reason,
          fetchedAt,
          durationMs: Math.round(performance.now() - startedAt),
        },
        requestSecrets,
      )
      throw new RawLogIncompleteError(
        `YouTube ${resource}.list 응답 본문 읽기 실패(${response.status}): ${reason}. 원본을 온전히 저장할 수 없어 수집을 중단합니다` +
          (saveFailure === null
            ? '(실패 기록은 저장됨).'
            : ` (실패 기록 저장도 실패: ${saveFailure}).`),
      )
    }
    const body = parseJsonOrText(text)
    const redactedBody = redactDeep(body, [this.#apiKey])
    const logSecrets =
      resource === 'search' ? searchLogSecrets(body, requestSecrets) : requestSecrets

    // 1) 오류 메시지를 만들기 전에 원본부터 저장한다. 키는 디코딩된 값(파싱 결과·params) 기준으로 제거한다.
    const saveFailure = await this.#save(
      {
        resource,
        params: redactedParams,
        status: response.status,
        ok: response.ok,
        body: resource === 'search' ? redactDeep(body, logSecrets) : redactedBody,
        fetchedAt,
        durationMs: Math.round(performance.now() - startedAt),
      },
      logSecrets,
    )

    // 2) 저장 실패가 우선. 원본 예외는 cause로 붙이지 않는다(CLI 출력에 비밀이 남지 않게).
    const apiError = response.ok
      ? null
      : toApiError(resource, response.status, body, searchPageToken !== undefined, logSecrets)
    if (saveFailure !== null) {
      throw new RawLogSaveError(
        apiError
          ? `원본 로그 저장 실패: ${saveFailure} (YouTube 응답 오류: ${apiError.message})`
          : `원본 로그 저장 실패: ${saveFailure}`,
      )
    }
    if (apiError) throw apiError
    if (typeof body === 'string') {
      throw new Error(`YouTube ${resource}.list 응답이 JSON이 아닙니다(${response.status}).`)
    }
    // 호출자는 다음 검색 페이지를 요청할 수 있도록 원본 로그에서 가린 응답 토큰을 받는다.
    return { data: redactedBody as T, fetchedAt }
  }

  /** 저장을 시도하고, 실패하면 키를 치환한 사유 문자열을 돌려준다(성공이면 null). */
  async #save(entry: RawLogEntry, secrets: readonly string[]): Promise<string | null> {
    try {
      await this.#sink.save(entry)
      return null
    } catch (error) {
      return redact(readErrorMessage(error), secrets)
    }
  }
}

export function createYouTubeClient(apiKey: string, sink: RawLogSink): YouTubeDiscoveryClient {
  return new YouTubeDiscoveryClient(apiKey, sink)
}

/**
 * playlistItems 항목 1개 → 최근 영상 1편(videoId 없으면 null).
 * 게시일은 영상 게시일(videoPublishedAt) 우선, 썸네일은 medium ?? default.
 */
export function toRecentVideo(item: YouTubePlaylistItem): RecentVideo | null {
  const videoId = item.contentDetails?.videoId
  if (!videoId) return null
  const snippet = item.snippet
  return {
    videoId,
    title: snippet?.title || UNTITLED_VIDEO,
    description: snippet?.description ?? '',
    publishedAt: item.contentDetails?.videoPublishedAt ?? snippet?.publishedAt ?? null,
    thumbnailUrl: snippet?.thumbnails?.medium?.url ?? snippet?.thumbnails?.default?.url ?? null,
  }
}

/**
 * 승인 채널 수집: playlistItems 항목 1개 → 후보 영상. 영상 ID나 영상 게시 시각(videoPublishedAt)이 없으면 null
 * (비공개·삭제 영상은 게시 시각이 오지 않는다). 썸네일은 medium ?? default
 */
export function toUploadEntry(item: YouTubePlaylistItem): UploadEntry | null {
  const videoId = item.contentDetails?.videoId
  const publishedAt = item.contentDetails?.videoPublishedAt
  if (!videoId || !publishedAt) return null
  const snippet = item.snippet
  return {
    videoId,
    publishedAt: new Date(publishedAt),
    title: snippet?.title || UNTITLED_VIDEO,
    description: snippet?.description ?? '',
    thumbnailUrl: snippet?.thumbnails?.medium?.url ?? snippet?.thumbnails?.default?.url ?? null,
  }
}

/** 승인 채널 수집: videos.list 항목 → 영상 ID별 길이(초, 형식이 다르면 null)·방송 상태 */
export function toVideoFacts(items: readonly YouTubeVideo[]): Map<string, VideoFacts> {
  const facts = new Map<string, VideoFacts>()
  for (const item of items) {
    if (!item.id) continue
    const duration = item.contentDetails?.duration
    facts.set(item.id, {
      durationSeconds: duration === undefined ? null : parseIsoDuration(duration),
      liveBroadcastContent: item.snippet?.liveBroadcastContent ?? null,
    })
  }
  return facts
}

/**
 * 상태 코드·reason·details reason·Google 오류 message로 오류를 만든다(URL은 싣지 않음).
 * 본문 형식이 어긋나도 throw하지 않고 아는 필드만 쓴다. message에 키 문자열이 섞여 와도 [REDACTED]로 치환한다.
 */
function toApiError(
  resource: string,
  status: number,
  parsed: unknown,
  hasSearchPageToken: boolean,
  secrets: readonly string[],
): Error {
  const error = asRecord(asRecord(parsed)?.error)
  const errors = Array.isArray(error?.errors) ? error.errors : []
  const reason = asNonEmptyString(asRecord(errors[0])?.reason)
  if (status === QUOTA_EXCEEDED_STATUS && reason === 'quotaExceeded') {
    return new YouTubeQuotaExceededError(
      'YouTube API 일일 쿼터를 초과했습니다(403 quotaExceeded). 쿼터가 초기화된 뒤(태평양 시간 자정) 다시 시도하세요.',
    )
  }
  const details = (Array.isArray(error?.details) ? error.details : [])
    .map((detail) => asNonEmptyString(asRecord(detail)?.reason))
    .filter((detail) => detail !== undefined)
  if (
    hasSearchPageToken &&
    status === BAD_REQUEST_STATUS &&
    isPageTokenRejection(errors, details)
  ) {
    return new YouTubePageTokenExpiredError('검색이 만료되었습니다. 첫 페이지부터 다시 수집하세요.')
  }
  const message = [
    `YouTube ${resource}.list 요청 실패: ${status}`,
    reason,
    details.length > 0 ? `(${details.join(', ')})` : undefined,
    asNonEmptyString(error?.message),
  ]
    .filter(Boolean)
    .join(' ')
  return new Error(redact(message, secrets))
}

function isPageTokenRejection(errors: readonly unknown[], details: readonly string[]): boolean {
  return (
    errors.some((entry) => {
      const error = asRecord(entry)
      return error?.reason === 'invalidPageToken' || error?.location === 'pageToken'
    }) ||
    details.includes('INVALID_PAGE_TOKEN') ||
    details.includes('invalidPageToken')
  )
}

function searchLogSecrets(body: unknown, requestSecrets: readonly string[]): string[] {
  const search = asRecord(body)
  const pageTokens = [search?.nextPageToken, search?.prevPageToken].flatMap((value) => {
    const token = asNonEmptyString(value)
    return token === undefined ? [] : [token]
  })
  return [...requestSecrets, ...pageTokens]
}

function readErrorMessage(error: unknown): string {
  return String((error as Error)?.message ?? error)
}

function redact(text: string, secrets: readonly string[]): string {
  return secrets.reduce((value, secret) => value.replaceAll(secret, REDACTED), text)
}

/** 파싱된 값의 모든 문자열(객체 키 포함)에서 키를 [REDACTED]로 바꾼다. JSON 이스케이프로 온 키도 디코딩 후라 잡힌다. */
function redactDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return redact(value, secrets)
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [redact(key, secrets), redactDeep(item, secrets)]),
    )
  }
  return value
}

/** JSON이면 파싱 결과, 아니면 원문 문자열(원본 로그에 그대로 남긴다) */
function parseJsonOrText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function asRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}
