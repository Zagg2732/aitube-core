// DiscoveryCollectionService(채널 수집 기능의 YouTube 단계) 단위 테스트: 페이지를 넘기며 고르는 흐름(경계·상한에서 멈춤, 쿼터 추정)과
// YouTube 호출 재시도·실패 코드 기록. 실제 모듈 배선(DatabaseModule·MongoModule·DiscoveryCollectionModule)에서 저장소·원본 로그·
// YouTube 클라이언트 팩토리·재시도 대기만 가짜로 바꾼다. 선별·재시도 규칙 분기는 channel-collection.test.ts,
// 수집 시작·예약·잡은 test/db/channel-collection.db.test.ts.
import { Test, type TestingModule } from '@nestjs/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseModule } from '../../../src/common/database/database.module.js'
import { MongoModule } from '../../../src/common/mongo/mongo.module.js'
import { YouTubeQuotaExceededError } from '../../../src/common/youtube/youtube-list.client.js'
import { YouTubeRawLogRepository } from '../../../src/common/youtube/youtube-raw-log.repository.js'
import { YOUTUBE_CLIENT_FACTORY } from '../../../src/modules/discovery/client/youtube-discovery.client.js'
import { DiscoveryCollectionModule } from '../../../src/modules/discovery/discovery.module.js'
import {
  COLLECTION_SLEEP,
  DiscoveryCollectionService,
} from '../../../src/modules/discovery/discovery.service.js'
import {
  ChannelCollectionRepository,
  type StartedCollection,
} from '../../../src/modules/discovery/repository/channel-collection.repository.js'
import { DiscoveryRepository } from '../../../src/modules/discovery/repository/discovery.repository.js'

const API_KEY = 'synthetic-collect-key-0001'
const NOW = new Date('2026-12-15T09:00:00.000Z')
/** 수집 기간(3달) 안·밖의 게시 시각 */
const IN_WINDOW = new Date('2026-12-01T00:00:00.000Z')
const OUT_OF_WINDOW = new Date('2026-09-01T00:00:00.000Z')
const PLAYLIST_ID = 'UUsynthetic0001'

const collections = {
  saveCollectedVideos: vi.fn(),
  failCollection: vi.fn(),
}
const sleep = vi.fn(async (_ms: number) => {})
const repository = { checkReady: vi.fn() }
const rawLog = { ensureIndexes: vi.fn() }
const client = { listUploadsPage: vi.fn(), getVideos: vi.fn() }
const createClient = vi.fn(() => client)

let moduleRef: TestingModule | undefined
let service: DiscoveryCollectionService

beforeEach(async () => {
  vi.resetAllMocks()
  createClient.mockImplementation(() => client)
  sleep.mockResolvedValue(undefined)
  repository.checkReady.mockResolvedValue(undefined)
  rawLog.ensureIndexes.mockResolvedValue(undefined)
  // 상세는 요청한 영상마다 10분짜리 일반 영상으로 준다
  client.getVideos.mockImplementation(async (ids: string[]) =>
    list(ids.map((id) => ({ id, contentDetails: { duration: 'PT10M' } }))),
  )
  vi.stubEnv('YOUTUBE_API_KEY', API_KEY)
  await compileService()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await moduleRef?.close()
  moduleRef = undefined
})

describe('영상 수집(collectChannelVideos)', () => {
  it('다음 페이지를 따라가다 기간 경계를 넘은 페이지에서 멈추고, 기간 안 영상만 상세를 물어 최신순으로 저장한다', async () => {
    client.listUploadsPage
      .mockResolvedValueOnce(list([upload('Page1_vid01', IN_WINDOW)], 'page-2'))
      .mockResolvedValueOnce(
        list([upload('Page2_vid01', IN_WINDOW, 1), upload('Page2_old01', OUT_OF_WINDOW)], 'page-3'),
      )

    const result = await service.collectChannelVideos(claimed(), NOW)

    expect(client.listUploadsPage.mock.calls).toEqual([
      [PLAYLIST_ID, undefined],
      [PLAYLIST_ID, 'page-2'],
    ])
    expect(client.getVideos.mock.calls).toEqual([[['Page1_vid01']], [['Page2_vid01']]])
    expect(result).toEqual({
      videoIds: ['Page1_vid01', 'Page2_vid01'],
      quotaUnits: 4,
      retryCount: 0,
    })
    expect(collections.saveCollectedVideos.mock.calls[0][1].map(readId)).toEqual(result.videoIds)
  })

  it('기간 안 영상이 없는 페이지는 상세를 부르지 않는다', async () => {
    client.listUploadsPage.mockResolvedValueOnce(list([upload('Only_old001', OUT_OF_WINDOW)], 'x'))
    expect(await service.collectChannelVideos(claimed(), NOW)).toEqual({
      videoIds: [],
      quotaUnits: 1,
      retryCount: 0,
    })
    expect(client.getVideos).not.toHaveBeenCalled()
  })

  it('30편을 채우면 다음 페이지가 있어도 더 읽지 않는다', async () => {
    const thirty = [...Array(30).keys()].map((n) => upload(`Full_vid${pad(n)}`, IN_WINDOW, n))
    client.listUploadsPage.mockResolvedValueOnce(list(thirty, 'page-2'))
    const result = await service.collectChannelVideos(claimed(), NOW)
    expect(client.listUploadsPage).toHaveBeenCalledOnce()
    expect(result.videoIds).toHaveLength(30)
    expect(result.quotaUnits).toBe(2)
  })

  it('업로드 재생목록이 없는 채널은 YouTube를 부르지 않고 0편으로 끝낸다', async () => {
    expect(await service.collectChannelVideos(claimed({ playlistId: null }), NOW)).toEqual({
      videoIds: [],
      quotaUnits: 0,
      retryCount: 0,
    })
    expect(client.listUploadsPage).not.toHaveBeenCalled()
  })
})

describe('YouTube 호출 재시도와 실패 기록', () => {
  it('일시 오류는 2·4초 기다려 다시 부르고 성공하면 재시도 횟수를 결과에 싣는다', async () => {
    client.listUploadsPage
      .mockRejectedValueOnce(new Error('YouTube playlistItems.list 요청 실패: 503'))
      .mockRejectedValueOnce(new Error('합성 네트워크 오류'))
      .mockResolvedValueOnce(list([upload('Retry_vid01', IN_WINDOW)]))

    const result = await service.collectChannelVideos(claimed(), NOW)

    expect(sleep.mock.calls).toEqual([[2_000], [4_000]])
    expect(result).toMatchObject({ videoIds: ['Retry_vid01'], retryCount: 2 })
  })

  it.each<[string, () => void, string, number]>([
    [
      '일시 오류가 재시도 3번 뒤에도 계속됨',
      () => client.listUploadsPage.mockRejectedValue(new Error('YouTube 요청 실패: 500')),
      'youtube_api_error',
      3,
    ],
    [
      '쿼터 초과(다시 부르지 않음)',
      () => client.listUploadsPage.mockRejectedValue(new YouTubeQuotaExceededError('합성')),
      'quota_exceeded',
      0,
    ],
    [
      'API 키 없음(YouTube를 부르지 않음)',
      () => vi.stubEnv('YOUTUBE_API_KEY', ''),
      'api_key_missing',
      0,
    ],
  ])('%s → 코드 %s, 재시도 %i번으로 실패를 기록한다', async (_label, arrange, code, retries) => {
    arrange()
    // API 키는 설정 provider가 만들어질 때 읽으므로 다시 조립한다
    await compileService()

    const error = await service.collectChannelVideos(claimed(), NOW).catch((caught) => caught)
    expect(await service.failCollection(claimed(), error, NOW)).toBe(code)

    expect(collections.failCollection).toHaveBeenCalledExactlyOnceWith(1, code, retries, NOW)
    expect(client.listUploadsPage).toHaveBeenCalledTimes(
      code === 'api_key_missing' ? 0 : retries + 1,
    )
    expect(collections.saveCollectedVideos).not.toHaveBeenCalled()
  })
})

async function compileService(): Promise<void> {
  await moduleRef?.close()
  moduleRef = await Test.createTestingModule({
    imports: [DatabaseModule, MongoModule, DiscoveryCollectionModule],
  })
    .overrideProvider(ChannelCollectionRepository)
    .useValue(collections)
    .overrideProvider(DiscoveryRepository)
    .useValue(repository)
    .overrideProvider(YouTubeRawLogRepository)
    .useValue(rawLog)
    .overrideProvider(YOUTUBE_CLIENT_FACTORY)
    .useValue(createClient)
    .overrideProvider(COLLECTION_SLEEP)
    .useValue(sleep)
    .compile()
  service = moduleRef.get(DiscoveryCollectionService)
}

function claimed(overrides: Partial<StartedCollection> = {}): StartedCollection {
  return { id: 1, channelId: 'UCsynthetic', playlistId: PLAYLIST_ID, ...overrides }
}

/** 게시 시각에서 minutesEarlier분 이른 업로드 항목(최신순 페이지 안의 순서를 만든다) */
function upload(videoId: string, publishedAt: Date, minutesEarlier = 0) {
  const at = new Date(publishedAt.getTime() - minutesEarlier * 60_000)
  return {
    snippet: { title: `합성 ${videoId}` },
    contentDetails: { videoId, videoPublishedAt: at.toISOString() },
  }
}

function list<T>(items: T[], nextPageToken?: string) {
  return { data: { items, nextPageToken }, fetchedAt: NOW }
}

function readId(video: { videoId: string }): string {
  return video.videoId
}

function pad(n: number): string {
  return String(n).padStart(3, '0')
}
