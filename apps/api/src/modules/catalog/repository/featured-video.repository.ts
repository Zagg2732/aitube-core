import { Inject, Injectable } from '@nestjs/common'
import { getTableName, isNull, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { DbWriteError, dbWrite } from '../../../common/database/db-write.js'
import { featuredVideos } from '../schema/catalog.schema.js'

type FeaturedVideoFields = 'videoId' | 'featuredAt' | 'featuredBy' | 'reasonText'
export type FeaturedVideoRecord = Pick<typeof featuredVideos.$inferSelect, FeaturedVideoFields>
type FeaturedVideoInsert = Pick<FeaturedVideoRecord, 'videoId' | 'featuredBy' | 'reasonText'>
type FeaturedVideoWriter = Pick<Database, 'update'>

const UNIQUE_VIOLATION = '23505'
const featuredVideoFields = {
  videoId: featuredVideos.videoId,
  featuredAt: featuredVideos.featuredAt,
  featuredBy: featuredVideos.featuredBy,
  reasonText: featuredVideos.reasonText,
}

@Injectable()
export class FeaturedVideoRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findFeaturedVideo(): Promise<FeaturedVideoRecord | null> {
    const [row] = await dbWrite(getTableName(featuredVideos), '현재 추천 조회', () =>
      this.db
        .select(featuredVideoFields)
        .from(featuredVideos)
        .where(isNull(featuredVideos.unfeaturedAt)),
    )
    return row ?? null
  }

  async saveFeaturedVideo(featured: FeaturedVideoInsert): Promise<FeaturedVideoRecord | null> {
    try {
      return await dbWrite(getTableName(featuredVideos), '추천 지정', () =>
        this.db.transaction(async (tx) => {
          await markFeaturedVideoAsUnfeatured(tx, featured.featuredBy)
          const [row] = await tx
            .insert(featuredVideos)
            .values(featured)
            .returning(featuredVideoFields)
          return row
        }),
      )
    } catch (error) {
      // 동시 지정이 먼저 활성 행을 삽입하면 이 트랜잭션 전체가 롤백된다.
      if (error instanceof DbWriteError && error.code === UNIQUE_VIOLATION) return null
      throw error
    }
  }

  async markFeaturedVideoAsUnfeatured(adminId: string): Promise<void> {
    await dbWrite(getTableName(featuredVideos), '추천 해제', () =>
      markFeaturedVideoAsUnfeatured(this.db, adminId),
    )
  }
}

async function markFeaturedVideoAsUnfeatured(
  db: FeaturedVideoWriter,
  adminId: string,
): Promise<void> {
  await db
    .update(featuredVideos)
    .set({ unfeaturedAt: sql`NOW()`, unfeaturedBy: adminId })
    .where(isNull(featuredVideos.unfeaturedAt))
}
