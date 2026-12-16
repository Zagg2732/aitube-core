import { sql } from 'drizzle-orm'
import { bigint, pgSchema, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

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
