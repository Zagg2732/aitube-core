// YouTube API 원본 응답 로그(MongoDB `youtube_api_raw`). 수집 명령(DiscoveryService)이 가공 전에 저장한다(fail-closed).
import { Inject, Injectable } from '@nestjs/common'
import type { Collection, MongoClient } from 'mongodb'
import { MONGO_CLIENT, MONGO_URI } from '../../../common/mongo/mongo.module.js'
import type { RawLogEntry, RawLogSink } from '../client/youtube-discovery.client.js'

/**
 * 원본 보관 기간 30일.
 * TTL 정책 값은 이 상수 한 곳에서만 정의한다.
 */
export const RAW_LOG_TTL_SECONDS = 2_592_000

/** 저장 DB는 URI 경로와 무관하게 aitube로 고정한다(aitube.youtube_api_raw). */
export const RAW_LOG_DB = 'aitube'
export const RAW_LOG_COLLECTION = 'youtube_api_raw'

export type RawLogDocument = RawLogEntry & { entityIds: string[] }

/** 응답에 등장한 채널·영상 ID(중복 제거). 실패 응답이나 형식이 다른 본문은 []. */
export function extractEntityIds(entry: Pick<RawLogEntry, 'resource' | 'ok' | 'body'>): string[] {
  const items = (entry.body as { items?: unknown } | null)?.items
  if (!entry.ok || !Array.isArray(items)) return []
  const ids = items.flatMap((item): unknown[] => {
    switch (entry.resource) {
      case 'search':
        return [item?.id?.channelId]
      case 'channels':
        return [item?.id]
      case 'playlistItems':
        return [item?.contentDetails?.videoId, item?.snippet?.channelId]
      default:
        return []
    }
  })
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))]
}

/**
 * Mongo 오류 메시지에서 URI 자격 증명을 지운다. CLI에는 이 정제된 메시지만 전달하고 원본 예외는 cause로 붙이지 않는다.
 * 드라이버 오류 객체는 토폴로지 등 진단 정보를 담고 있어 그대로 출력하면 접속 정보가 남을 수 있다.
 */
export function sanitizeMongoMessage(message: string, uri: string): string {
  let text = message.replace(/(mongodb(?:\+srv)?:\/\/)[^@/\s]*@/gi, '$1[REDACTED]@')
  for (const secret of credentialLiterals(uri)) text = text.replaceAll(secret, '[REDACTED]')
  return text
}

/**
 * URI에서 사용자명·비밀번호 리터럴(인코딩·디코딩 둘 다)을 문자열 처리로 뽑는다.
 * new URL()은 다중 호스트(mongodb://u:p@h1,h2/)를 거절하므로 쓰지 않는다.
 * 자격 증명 = '://' 뒤 authority(첫 '/'·'?' 전)에서 마지막 '@' 앞부분.
 */
function credentialLiterals(uri: string): string[] {
  const scheme = uri.indexOf('://')
  const rest = scheme >= 0 ? uri.slice(scheme + 3) : uri
  const authority = rest.split(/[/?]/, 1)[0]
  const at = authority.lastIndexOf('@')
  if (at < 0) return []
  const credentials = authority.slice(0, at)
  const colon = credentials.indexOf(':')
  const parts =
    colon < 0 ? [credentials] : [credentials.slice(0, colon), credentials.slice(colon + 1)]
  const literals = parts.flatMap((part) => [part, safeDecode(part)])
  // 긴 것부터 치환해야 부분 문자열이 먼저 바뀌어 긴 리터럴이 남는 일이 없다
  return [...new Set(literals.filter((literal) => literal !== ''))].sort(
    (a, b) => b.length - a.length,
  )
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const messageOf = (error: unknown) => String((error as Error)?.message ?? error)

/**
 * MongoModule의 MongoClient로 원본을 저장한다. 앱 부팅 때는 연결하지 않고,
 * 수집 명령(DiscoveryService)이 API 호출 전에 ensureIndexes()를 명시적으로 호출해 연결·인덱스 생성·TTL 검증을 마친다.
 * 클라이언트 종료는 MongoModule이 앱 종료 때 한다.
 */
@Injectable()
export class YouTubeRawLogRepository implements RawLogSink {
  readonly #client: MongoClient
  readonly #uri: string
  readonly #collection: Collection<RawLogDocument>

  constructor(@Inject(MONGO_CLIENT) client: MongoClient, @Inject(MONGO_URI) uri: string) {
    this.#client = client
    this.#uri = uri
    // URI의 w=0 등 비확인 쓰기를 무력화: 컬렉션 수준 writeConcern이 URI·클라이언트 설정보다 우선한다
    this.#collection = client
      .db(RAW_LOG_DB)
      .collection<RawLogDocument>(RAW_LOG_COLLECTION, { writeConcern: { w: 'majority' } })
  }

  /** 연결하고 인덱스를 멱등 생성·검증한다. 실패하면 정제된 메시지(URI 자격 증명 제거, cause 없음)로 던진다. */
  async ensureIndexes(): Promise<void> {
    try {
      await this.#client.connect()
    } catch (error) {
      throw new Error(`MongoDB 연결 실패: ${sanitizeMongoMessage(messageOf(error), this.#uri)}`)
    }
    try {
      await this.#createAndVerifyIndexes()
    } catch (error) {
      throw new Error(sanitizeMongoMessage(messageOf(error), this.#uri))
    }
  }

  async save(entry: RawLogEntry): Promise<void> {
    let result: { acknowledged: boolean }
    try {
      result = await this.#collection.insertOne({ ...entry, entityIds: extractEntityIds(entry) })
    } catch (error) {
      throw new Error(`MongoDB 저장 실패: ${sanitizeMongoMessage(messageOf(error), this.#uri)}`)
    }
    if (result.acknowledged !== true) {
      throw new Error('MongoDB 저장 실패: 쓰기가 확인되지 않았습니다(acknowledged=false).')
    }
  }

  async #createAndVerifyIndexes(): Promise<void> {
    try {
      await this.#collection.createIndex(
        { fetchedAt: 1 },
        { expireAfterSeconds: RAW_LOG_TTL_SECONDS },
        undefined,
      )
      await this.#collection.createIndex({ entityIds: 1 })
    } catch (error) {
      throw new Error(
        `${RAW_LOG_COLLECTION} 인덱스 생성 실패(기존 TTL 인덱스 값이 ${RAW_LOG_TTL_SECONDS}초가 아니면 정책 불일치): ${messageOf(error)}`,
      )
    }
    // 이름이 다른 fetchedAt 인덱스 등으로 TTL 값이 어긋나 있으면 조용히 넘어가지 않는다
    const ttl = (await this.#collection.listIndexes().toArray()).filter(
      (index) => index.key?.fetchedAt !== undefined,
    )
    if (ttl.length !== 1 || ttl[0].expireAfterSeconds !== RAW_LOG_TTL_SECONDS) {
      throw new Error(
        `${RAW_LOG_COLLECTION}.fetchedAt TTL 인덱스가 정책 값(${RAW_LOG_TTL_SECONDS}초)과 다릅니다: ${JSON.stringify(ttl.map((index) => ({ name: index.name, expireAfterSeconds: index.expireAfterSeconds })))}`,
      )
    }
  }
}
