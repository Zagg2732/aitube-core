// 재평가: DB에 저장된 채널 입력값으로 1차 필터를 다시 돌려 판정만 갱신한다. YouTube API를 호출하지 않는다.
// last_fetched_at(수집 시각)은 바꾸지 않고, 읽은 뒤 다시 수집된 채널은 건너뛴다. 변경 전후 pass/review/reject 수를 출력한다.
// 실행: 루트에서 `npm run discovery:reevaluate`
import type { Decision } from '@aitube/contracts'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { databaseUrl } from '../src/common/database/database-url.ts'
import { evaluateChannel, RULE_VERSION } from '../src/modules/discovery/domain/channel-filter.ts'
import { DiscoveryRepository } from '../src/modules/discovery/infra/discovery.repository.ts'

const tally = (decisions: Decision[]) => {
  const counts = { pass: 0, review: 0, reject: 0 }
  for (const decision of decisions) counts[decision] += 1
  return `pass ${counts.pass} · review ${counts.review} · reject ${counts.reject}`
}

const pool = new pg.Pool({ connectionString: databaseUrl() })
try {
  const repository = new DiscoveryRepository(drizzle(pool))
  const stored = await repository.listForReevaluation()
  const evaluatedAt = new Date()
  const evaluated = stored.map(({ input }) => ({
    ...evaluateChannel(input),
    ruleVersion: RULE_VERSION,
    evaluatedAt,
  }))
  // 읽은 뒤 수집이 끼어든 채널(last_fetched_at 변경)은 예전 입력의 판정이라 건너뛴다
  const { updatedIds, skipped } = await repository.updateEvaluations(
    evaluated.map((channel, index) => ({ channel, lastFetchedAt: stored[index].lastFetchedAt })),
  )

  // 집계는 실제 갱신 결과 기준: 건너뛴 채널은 이전 판정이 유지된 것으로 센다
  const applied = new Set(updatedIds)
  const after = stored.map((row, index) =>
    applied.has(row.input.id) ? evaluated[index].decision : row.decision,
  )
  const changed = after.filter((decision, index) => decision !== stored[index].decision)
  console.log(
    `재평가 ${evaluated.length}개 (규칙 ${RULE_VERSION}) · 갱신 ${updatedIds.length} · 건너뜀 ${skipped}(읽은 뒤 다시 수집됨) · 판정 변경 ${changed.length}개`,
  )
  console.log(`이전: ${tally(stored.map((row) => row.decision))}`)
  console.log(`이후: ${tally(after)}`)
} finally {
  await pool.end()
}
