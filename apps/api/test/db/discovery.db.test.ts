// discovery 스키마 DB 통합 테스트. npm run verify:db가 임시 Postgres에 마이그레이션을 적용한 뒤 실행한다.
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import {
  channelCandidates,
  channelVideos,
} from '../../src/modules/discovery/schema/discovery.schema.js'

// 앱 기본값(사용자 개발 DB)으로 붙지 않도록, verify:db가 주입하는 전용 변수가 없으면 쿼리 전에 중단한다
const testDatabaseUrl = process.env.AITUBE_TEST_DATABASE_URL
if (!testDatabaseUrl) {
  throw new Error(
    'AITUBE_TEST_DATABASE_URL이 없습니다. DB 테스트는 npm run verify:db로 실행하세요.',
  )
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl })
const db = drizzle(pool)

afterAll(async () => {
  await pool.end()
})

describe('discovery 스키마', () => {
  it('discovery 스키마에 아홉 테이블(후보·영상·실행 기록·관리자 판정·채널 수집·수집 예약·수집 영상·정기 수집 회차·옛 정기 수집 마지막 회차)과 최근 영상 인덱스가 있다', async () => {
    const tables = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'discovery' ORDER BY table_name",
    )
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      'channel_candidates',
      'channel_collections',
      'channel_videos',
      'collected_videos',
      'collection_schedules',
      'human_labels',
      'periodic_collection_rounds',
      'periodic_collection_schedule',
      'runs',
    ])
    const indexes = await pool.query(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'discovery' AND indexname = 'channel_videos_channel_published_idx'",
    )
    expect(indexes.rows[0]?.indexdef).toContain('(channel_id, published_at DESC NULLS LAST)')
  })

  it('후보 1건을 Drizzle로 넣고 읽으면 판정·jsonb·timestamptz가 그대로 돌아온다', async () => {
    const input = candidate('UC_fake_roundtrip')
    await db.insert(channelCandidates).values(input)

    const [row] = await db
      .select()
      .from(channelCandidates)
      .where(eq(channelCandidates.channelId, 'UC_fake_roundtrip'))
    expect(row).toMatchObject(input)
    expect(row.evaluatedAt.toISOString()).toBe('2026-12-05T01:02:03.000Z')
    expect(row.firstSeenAt).toBeInstanceOf(Date)
  })

  it('없는 채널을 참조하는 영상은 FK 위반으로 거절된다', async () => {
    await expect(
      db.insert(channelVideos).values({
        videoId: 'vid_fake_missing',
        channelId: 'UC_fake_missing',
        title: '없는 영상',
        description: '',
      }),
    ).rejects.toMatchObject({ cause: { code: '23503' } })
  })

  it('decision이 pass·review·reject가 아니면 CHECK 위반으로 거절된다', async () => {
    const input = { ...candidate('UC_fake_bad_decision'), decision: 'maybe' as 'pass' }
    await expect(db.insert(channelCandidates).values(input)).rejects.toMatchObject({
      cause: { code: '23514', constraint: 'channel_candidates_decision_check' },
    })
  })
  it('정기 수집 회차는 상태별 칸을 지켜야 한다: missed 행에 결과 값 하나(quota_units)만 있어도 CHECK 위반으로 거절된다', async () => {
    await expect(
      pool.query(
        `INSERT INTO discovery.periodic_collection_rounds (slot_at, state, quota_units)
         VALUES ('2026-12-23T03:00:00Z', 'missed', 0)`,
      ),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'periodic_collection_rounds_state_fields_check',
    })
  })
})

function candidate(channelId: string): typeof channelCandidates.$inferInsert {
  return {
    channelId,
    title: '테스트 채널',
    customUrl: '@test-channel',
    thumbnailUrl: 'https://example.com/thumb.jpg',
    description: '설명',
    publishedAt: new Date('2020-01-02T03:04:05.000Z'),
    country: 'KR',
    defaultLanguage: 'ko',
    subscriberCount: 123456789012,
    hiddenSubscriberCount: false,
    videoCount: 42,
    viewCount: 9876543210,
    uploadsPlaylistId: 'UU_fake_001',
    decision: 'pass',
    reasons: ['MEETS_SUBSCRIBER_THRESHOLD', 'AI_TOPIC_MATCHED'],
    signals: {
      categoryHints: ['ai_dev'],
      matchedKeywords: ['LLM'],
      subscriberTier: '100k_plus',
      flags: ['KOREAN_METADATA'],
    },
    ruleVersion: 'v1',
    evaluatedAt: new Date('2026-12-05T01:02:03.000Z'),
  }
}
