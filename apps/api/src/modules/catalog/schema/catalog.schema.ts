import { CLASSIFICATION_CATEGORIES, type ClassificationCategory } from '@aitube/job-contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

const categoryCodes = sql.raw(
  CLASSIFICATION_CATEGORIES.map((category) => `'${category}'`).join(', '),
)

export const catalog = pgSchema('catalog')

export const featuredVideos = catalog.table(
  'featured_videos',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    videoId: text('video_id').notNull(),
    featuredAt: timestamp('featured_at', { withTimezone: true }).notNull().defaultNow(),
    featuredBy: text('featured_by').notNull(),
    unfeaturedAt: timestamp('unfeatured_at', { withTimezone: true }),
    unfeaturedBy: text('unfeatured_by'),
    reasonText: text('reason_text'),
  },
  (table) => [
    uniqueIndex('featured_videos_one_active_idx')
      .on(sql`(1)`)
      .where(sql`${table.unfeaturedAt} IS NULL`),
  ],
)

export const videoStats = catalog.table(
  'video_stats',
  {
    videoId: text('video_id').primaryKey(),
    viewCount: bigint('view_count', { mode: 'bigint' }),
    likeCount: bigint('like_count', { mode: 'bigint' }),
    commentCount: bigint('comment_count', { mode: 'bigint' }),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    missingSince: timestamp('missing_since', { withTimezone: true }),
  },
  (table) => [
    check(
      'video_stats_sample_state_check',
      sql`
        (${table.fetchedAt} IS NULL AND ${table.viewCount} IS NULL
          AND ${table.likeCount} IS NULL AND ${table.commentCount} IS NULL
          AND ${table.missingSince} IS NOT NULL)
        OR (${table.fetchedAt} IS NOT NULL AND ${table.viewCount} IS NOT NULL)
      `,
    ),
  ],
)

export const videoStatsHistory = catalog.table(
  'video_stats_history',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    videoId: text('video_id').notNull(),
    viewCount: bigint('view_count', { mode: 'bigint' }).notNull(),
    likeCount: bigint('like_count', { mode: 'bigint' }),
    commentCount: bigint('comment_count', { mode: 'bigint' }),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('video_stats_history_video_fetched_idx').on(table.videoId, table.fetchedAt)],
)

export const videoStatsSchedule = catalog.table(
  'video_stats_schedule',
  {
    id: integer('id').primaryKey(),
    lastSucceededAt: timestamp('last_succeeded_at', { withTimezone: true }),
    lastFailedAt: timestamp('last_failed_at', { withTimezone: true }),
  },
  (table) => [check('video_stats_schedule_singleton_check', sql`${table.id} = 1`)],
)

export const categoryDecisions = catalog.table(
  'category_decisions',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    videoId: text('video_id').notNull(),
    category: text('category').$type<ClassificationCategory>().notNull(),
    classificationRevisionId: bigint('classification_revision_id', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('category_decisions_video_latest_idx').on(
      table.videoId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    check('category_decisions_category_check', sql`${table.category} IN (${categoryCodes})`),
  ],
)
