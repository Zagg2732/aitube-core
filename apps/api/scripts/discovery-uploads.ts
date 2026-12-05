// 수동 수집: 누적 채널 스냅샷 중 1차 필터 REJECT가 아닌 채널의 최근 업로드 10편(playlistItems.list)을
// YOUTUBE_SAMPLE_DIR에 시각별 파일로 저장한다.
// 모든 응답은 가공 전에 MongoDB(MONGODB_URI) youtube_api_raw에 원본으로 저장한다. 저장에 실패하면
// 파일을 쓰지 않고 throw로 끝난다(exit 1). Mongo 연결은 성공·실패 모두 finally에서 닫는다.
// 실행: 루트에서 `npm run discovery:uploads`
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { mongoUrl } from '../src/common/mongo/mongo-url.ts'
import { evaluateChannel } from '../src/modules/discovery/domain/channel-filter.ts'
import type { YouTubePlaylistItem } from '../src/modules/discovery/infra/youtube.types.ts'
import {
  RawLogSaveError,
  YouTubeDiscoveryClient,
  YouTubeQuotaExceededError,
} from '../src/modules/discovery/infra/youtube-discovery.client.ts'
import { YouTubeRawLogRepository } from '../src/modules/discovery/infra/youtube-raw-log.repository.ts'
import { YouTubeSampleClient } from '../src/modules/discovery/infra/youtube-sample.client.ts'

const apiKey = process.env.YOUTUBE_API_KEY?.trim()
const sampleDir = process.env.YOUTUBE_SAMPLE_DIR?.trim()
if (!apiKey || !sampleDir) {
  console.error(
    'YOUTUBE_API_KEY와 YOUTUBE_SAMPLE_DIR를 aitube-core/.env.local에 설정한 뒤 다시 실행하세요. (API를 호출하지 않았습니다)',
  )
  process.exit(1)
}

// 대상: PASS·REVIEW이면서 업로드 재생목록이 있는 채널
const { channels } = await new YouTubeSampleClient().loadChannels()
const targets = channels.flatMap((channel) => {
  const playlistId = channel.contentDetails?.relatedPlaylists?.uploads
  return evaluateChannel(channel).decision !== 'reject' && playlistId
    ? [{ channelId: channel.id, playlistId }]
    : []
})

// 채널마다 순차 1회 호출(1 unit). 원본 저장 실패는 전체 중단(파일 미작성), quotaExceeded면 수집 중단,
// 그 밖의 API 오류는 기록하고 계속한다. 인덱스 생성·검증까지 성공해야 API를 호출한다.
const rawLog = await YouTubeRawLogRepository.connect(mongoUrl())
try {
  const client = new YouTubeDiscoveryClient(apiKey, rawLog)
  const items: YouTubePlaylistItem[] = []
  const failures: { channelId: string; reason: string }[] = []
  let calls = 0
  let succeeded = 0
  for (const { channelId, playlistId } of targets) {
    calls += 1
    try {
      items.push(...(await client.getRecentUploads(playlistId)).items)
      succeeded += 1
    } catch (error) {
      // 저장 실패·본문 읽기 실패(RawLogIncompleteError는 RawLogSaveError 하위)는 전체 중단
      if (error instanceof RawLogSaveError) throw error
      if (error instanceof YouTubeQuotaExceededError) {
        console.error(`${error.message} (${calls}/${targets.length}번째 채널에서 중단)`)
        break
      }
      failures.push({ channelId, reason: (error as Error).message })
    }
  }

  const timestamp = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' })
    .replace(/[-:]/g, '')
    .replace(' ', '_')
  const uploadsPath = path.join(sampleDir, `채널동영상목록_response_${timestamp}.json`)
  await writeFile(uploadsPath, `${JSON.stringify({ items, failures }, null, 2)}\n`, { flag: 'wx' })

  console.log(
    `대상 채널 ${targets.length}개 · 성공 ${succeeded} · 실패 ${failures.length} · 영상 항목 ${items.length}건`,
  )
  console.log(`사용 쿼터 추정: ${calls} units`)
  console.log(`저장: ${uploadsPath}`)
} finally {
  await rawLog.close()
}
