// Postgres `discovery` 스키마 테이블 정의(Drizzle). 마이그레이션 SQL은 drizzle-kit generate로 apps/api/drizzle/에 만든다.
import type { ChannelSignals, Decision, Reason } from '@aitube/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'

export const discoverySchema = pgSchema('discovery')

const timestamptz = (name: string) => timestamp(name, { withTimezone: true })

/** 1차 필터 대상 채널: 채널 입력값 + 판정 결과(ChannelEvaluation 기준) */
export const channelCandidates = discoverySchema.table(
  'channel_candidates',
  {
    channelId: text('channel_id').primaryKey(),
    title: text('title').notNull(),
    customUrl: text('custom_url'),
    thumbnailUrl: text('thumbnail_url'),
    description: text('description').notNull(),
    publishedAt: timestamptz('published_at'),
    country: text('country'),
    defaultLanguage: text('default_language'),
    // mode 'number': 계약(number)과 같고, 실제 값은 Number.MAX_SAFE_INTEGER(약 9e15)보다 훨씬 작다
    subscriberCount: bigint('subscriber_count', { mode: 'number' }),
    hiddenSubscriberCount: boolean('hidden_subscriber_count').notNull(),
    videoCount: integer('video_count'),
    viewCount: bigint('view_count', { mode: 'number' }),
    uploadsPlaylistId: text('uploads_playlist_id'),
    decision: text('decision').$type<Decision>().notNull(),
    reasons: jsonb('reasons').$type<Reason[]>().notNull(),
    signals: jsonb('signals').$type<ChannelSignals>().notNull(),
    ruleVersion: text('rule_version').notNull(),
    evaluatedAt: timestamptz('evaluated_at').notNull(),
    firstSeenAt: timestamptz('first_seen_at').notNull().defaultNow(),
    lastFetchedAt: timestamptz('last_fetched_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check(
      'channel_candidates_decision_check',
      sql`${table.decision} in ('pass', 'review', 'reject')`,
    ),
  ],
)

/** 채널의 최근 업로드(RecentVideo 기준 + 소속 채널 FK) */
export const channelVideos = discoverySchema.table(
  'channel_videos',
  {
    videoId: text('video_id').primaryKey(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelCandidates.channelId, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    publishedAt: timestamptz('published_at'),
    thumbnailUrl: text('thumbnail_url'),
    lastFetchedAt: timestamptz('last_fetched_at').notNull().defaultNow(),
  },
  (table) => [
    index('channel_videos_channel_published_idx').on(table.channelId, table.publishedAt.desc()),
  ],
)
