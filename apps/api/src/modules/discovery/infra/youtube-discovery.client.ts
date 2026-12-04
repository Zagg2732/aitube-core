import type { YouTubeChannel, YouTubeSearchItem } from './youtube.types.js'

const BASE_URL = 'https://www.googleapis.com/youtube/v3'
const MAX_CHANNEL_IDS = 50

/** list 응답 원형. 저장 시 기존 샘플 파일 형식을 그대로 유지하려고 본문 전체를 반환한다. */
export interface YouTubeListResponse<T> {
  items: T[]
}

/**
 * YouTube Data API v3 live 호출(search.list·channels.list). 재시도 없이 실패 즉시 throw한다.
 * API 키는 X-goog-api-key 헤더로만 보내며 URL·오류 메시지에 싣지 않는다.
 */
export class YouTubeDiscoveryClient {
  readonly #apiKey: string
  readonly #fetchImpl: typeof fetch

  constructor(apiKey: string, fetchImpl: typeof fetch = fetch) {
    this.#apiKey = apiKey
    this.#fetchImpl = fetchImpl
  }

  /** 1페이지(최대 50건)만 가져온다. nextPageToken은 따라가지 않는다. */
  searchChannels(query: string): Promise<YouTubeListResponse<YouTubeSearchItem>> {
    return this.#get('search', {
      part: 'snippet',
      type: 'channel',
      order: 'relevance',
      regionCode: 'KR',
      relevanceLanguage: 'ko',
      topicId: '/m/07c1v',
      maxResults: '50',
      q: query,
    })
  }

  /** 최대 50개 ID를 1회 호출로 조회한다. */
  getChannels(ids: readonly string[]): Promise<YouTubeListResponse<YouTubeChannel>> {
    if (ids.length > MAX_CHANNEL_IDS) {
      throw new Error(`channels.list는 한 번에 최대 ${MAX_CHANNEL_IDS}개까지 조회합니다.`)
    }
    return this.#get('channels', { part: 'snippet,statistics,contentDetails', id: ids.join(',') })
  }

  async #get<T>(resource: string, params: Record<string, string>): Promise<YouTubeListResponse<T>> {
    const url = new URL(`${BASE_URL}/${resource}`)
    url.search = new URLSearchParams(params).toString()
    const response = await this.#fetchImpl(url, { headers: { 'X-goog-api-key': this.#apiKey } })
    if (!response.ok) throw new Error(await errorMessage(resource, response))
    return (await response.json()) as YouTubeListResponse<T>
  }
}

/** 상태 코드와 reason만 쓴다(응답 본문·URL·키는 싣지 않음). */
async function errorMessage(resource: string, response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    error?: { errors?: { reason?: string }[] }
  } | null
  const reason = body?.error?.errors?.[0]?.reason
  if (response.status === 403 && reason === 'quotaExceeded') {
    return 'YouTube API 일일 쿼터를 초과했습니다(403 quotaExceeded). 쿼터가 초기화된 뒤(태평양 시간 자정) 다시 시도하세요.'
  }
  return `YouTube ${resource}.list 요청 실패: ${response.status}${reason ? ` ${reason}` : ''}`
}
