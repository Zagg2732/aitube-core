// 수동 수집: search.list 1페이지 → 채널 ID 중복 제거 → channels.list 1배치 → YOUTUBE_SAMPLE_DIR에 시각별 저장.
// 실행: 루트에서 `npm run discovery:fetch` (Node 타입 스트리핑 + --env-file-if-exists=.env.local)
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { YouTubeDiscoveryClient } from '../src/modules/discovery/infra/youtube-discovery.client.ts'

const QUERY =
  '"AI 개발"|"LLM 개발"|"인공지능"|"랭체인"|"AI 에이전트"|"클로드" -부업 -수익화 -음악 -Tamil -Hindi'

const apiKey = process.env.YOUTUBE_API_KEY?.trim()
const sampleDir = process.env.YOUTUBE_SAMPLE_DIR?.trim()
if (!apiKey || !sampleDir) {
  console.error(
    'YOUTUBE_API_KEY와 YOUTUBE_SAMPLE_DIR를 aitube-core/.env.local에 설정한 뒤 다시 실행하세요. (API를 호출하지 않았습니다)',
  )
  process.exit(1)
}

const client = new YouTubeDiscoveryClient(apiKey)
const search = await client.searchChannels(QUERY)
const ids = [
  ...new Set(search.items.map((item) => item.id?.channelId).filter((id) => id !== undefined)),
]
// ID가 없으면 channels.list를 호출하지 않는다 (쿼터: search.list 100 + channels.list 1)
const channels = ids.length > 0 ? await client.getChannels(ids) : { items: [] }
const estimatedQuotaUnits = ids.length > 0 ? 101 : 100

const timestamp = new Date()
  .toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' })
  .replace(/[-:]/g, '')
  .replace(' ', '_')
const searchPath = path.join(sampleDir, `채널검색_response_${timestamp}.json`)
const channelsPath = path.join(sampleDir, `채널상세_response_${timestamp}.json`)
await writeFile(searchPath, `${JSON.stringify(search, null, 2)}\n`, { flag: 'wx' })
await writeFile(channelsPath, `${JSON.stringify(channels, null, 2)}\n`, { flag: 'wx' })

console.log(
  `검색 결과 ${search.items.length}건 · 고유 채널 ${ids.length}개 · 상세 ${channels.items.length}개`,
)
console.log(`사용 쿼터 추정: ${estimatedQuotaUnits} units`)
console.log(`저장: ${searchPath}`)
console.log(`저장: ${channelsPath}`)
