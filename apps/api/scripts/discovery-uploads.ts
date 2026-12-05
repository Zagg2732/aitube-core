// 수동 수집: DB의 REJECT가 아닌 채널(업로드 재생목록 있음)마다 최근 업로드 10편(playlistItems.list)을 받아
// discovery.channel_videos에 upsert한다.
// 모든 응답은 가공 전에 MongoDB(MONGODB_URI) youtube_api_raw에 원본으로 저장한다(fail-closed).
// 실행: 루트에서 `npm run discovery:uploads`
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { databaseUrl } from '../src/common/database/database-url.ts'
import { mongoUrl } from '../src/common/mongo/mongo-url.ts'
import { DiscoveryRepository } from '../src/modules/discovery/infra/discovery.repository.ts'
import {
  RawLogSaveError,
  toRecentVideo,
  YouTubeDiscoveryClient,
  YouTubeQuotaExceededError,
} from '../src/modules/discovery/infra/youtube-discovery.client.ts'
import { YouTubeRawLogRepository } from '../src/modules/discovery/infra/youtube-raw-log.repository.ts'

const apiKey = process.env.YOUTUBE_API_KEY?.trim()
if (!apiKey) {
  console.error(
    'YOUTUBE_API_KEY를 aitube-core/.env.local에 설정한 뒤 다시 실행하세요. (API를 호출하지 않았습니다)',
  )
  process.exit(1)
}

const pool = new pg.Pool({ connectionString: databaseUrl() })
try {
  const repository = new DiscoveryRepository(drizzle(pool))
  const targets = await repository.listUploadTargets()

  // 채널마다 순차 1회 호출(1 unit)
  // 채널마다 별도 트랜잭션으로 중단 전에 저장한 채널은 그대로 남는다.
  const rawLog = await YouTubeRawLogRepository.connect(mongoUrl())
  try {
    const client = new YouTubeDiscoveryClient(apiKey, rawLog)
    const failures: { channelId: string; reason: string }[] = []
    let calls = 0
    let succeeded = 0
    let videoCount = 0
    for (const { channelId, playlistId } of targets) {
      calls += 1
      let fetched: Awaited<ReturnType<typeof client.getRecentUploads>>
      try {
        fetched = await client.getRecentUploads(playlistId)
      } catch (error) {
        // 저장 실패·본문 읽기 실패(RawLogIncompleteError는 RawLogSaveError 하위)는 전체 중단
        if (error instanceof RawLogSaveError) throw error
        if (error instanceof YouTubeQuotaExceededError) {
          console.error(`${error.message} (${calls}/${targets.length}번째 채널에서 중단)`)
          break
        }
        failures.push({ channelId, reason: (error as Error).message })
        continue
      }
      // last_fetched_at = 원본 저장이 끝난 playlistItems 문서의 fetchedAt(같은 값)
      const videos = fetched.data.items.map(toRecentVideo).filter((video) => video !== null)
      // 실제로 쓴 행 수(더 최근 수집본이 있어 건너뛴 영상은 제외)
      videoCount += await repository.upsertVideos(channelId, videos, fetched.fetchedAt)
      succeeded += 1
    }

    for (const { channelId, reason } of failures) console.error(`실패 ${channelId}: ${reason}`)
    console.log(
      `대상 채널 ${targets.length}개 · 성공 ${succeeded} · 실패 ${failures.length} · 영상 저장 ${videoCount}건`,
    )
    console.log(`사용 쿼터 추정: ${calls} units`)
  } finally {
    await rawLog.close()
  }
} finally {
  await pool.end()
}
