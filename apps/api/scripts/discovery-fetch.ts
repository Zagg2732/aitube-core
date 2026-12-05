// 수동 수집: search.list 1페이지 → 채널 ID 중복 제거 → channels.list 1배치 → 1차 필터 → Postgres upsert.
// 모든 응답은 가공 전에 MongoDB(MONGODB_URI) youtube_api_raw에 원본으로 저장한다(fail-closed). 
// 실행: 루트에서 `npm run discovery:fetch` (Node 타입 스트리핑 + --env-file-if-exists=.env.local)
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { databaseUrl } from '../src/common/database/database-url.ts'
import { mongoUrl } from '../src/common/mongo/mongo-url.ts'
import { evaluateChannel, RULE_VERSION } from '../src/modules/discovery/domain/channel-filter.ts'
import { DiscoveryRepository } from '../src/modules/discovery/infra/discovery.repository.ts'
import { YouTubeDiscoveryClient } from '../src/modules/discovery/infra/youtube-discovery.client.ts'
import { YouTubeRawLogRepository } from '../src/modules/discovery/infra/youtube-raw-log.repository.ts'

const QUERY =
  '"AI 개발"|"LLM 개발"|"인공지능"|"랭체인"|"AI 에이전트"|"클로드" -부업 -수익화 -음악 -Tamil -Hindi'

const apiKey = process.env.YOUTUBE_API_KEY?.trim()
if (!apiKey) {
  console.error(
    'YOUTUBE_API_KEY를 aitube-core/.env.local에 설정한 뒤 다시 실행하세요. (API를 호출하지 않았습니다)',
  )
  process.exit(1)
}

const pool = new pg.Pool({ connectionString: databaseUrl() })
try {
  // Postgres 접속과 Mongo 인덱스 생성·검증이 모두 성공해야 API를 호출한다
  await pool.query('select 1 from discovery.channel_candidates limit 0')
  const rawLog = await YouTubeRawLogRepository.connect(mongoUrl())
  try {
    const client = new YouTubeDiscoveryClient(apiKey, rawLog)
    const search = (await client.searchChannels(QUERY)).data
    const ids = [
      ...new Set(search.items.map((item) => item.id?.channelId).filter((id) => id !== undefined)),
    ]
    // ID가 없으면 channels.list를 호출하지 않는다 (쿼터: search.list 100 + channels.list 1)
    const fetched = ids.length > 0 ? await client.getChannels(ids) : null
    const estimatedQuotaUnits = ids.length > 0 ? 101 : 100

    // last_fetched_at·evaluated_at = 원본 저장이 끝난 channels.list 문서의 fetchedAt(같은 값)
    const evaluated = fetched
      ? fetched.data.items.map((channel) => ({
          ...evaluateChannel(channel),
          ruleVersion: RULE_VERSION,
          evaluatedAt: fetched.fetchedAt,
        }))
      : []
    const written = fetched
      ? await new DiscoveryRepository(drizzle(pool)).upsertChannels(evaluated, fetched.fetchedAt)
      : 0

    const counts = { pass: 0, review: 0, reject: 0 }
    for (const channel of evaluated) counts[channel.decision] += 1
    console.log(
      `검색 결과 ${search.items.length}건 · 고유 채널 ${ids.length}개 · 상세 ${evaluated.length}개`,
    )
    console.log(
      `판정 pass ${counts.pass} · review ${counts.review} · reject ${counts.reject} · DB 저장 ${written}개` +
        (written < evaluated.length
          ? ` (더 최근 수집본이 있어 건너뜀 ${evaluated.length - written}개)`
          : ''),
    )
    console.log(`사용 쿼터 추정: ${estimatedQuotaUnits} units`)
  } finally {
    await rawLog.close()
  }
} finally {
  await pool.end()
}
