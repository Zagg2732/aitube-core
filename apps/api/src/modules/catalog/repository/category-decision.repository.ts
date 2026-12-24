import { Inject, Injectable } from '@nestjs/common'
import { type AnyColumn, desc, eq, getTableName, inArray } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { categoryDecisions } from '../schema/catalog.schema.js'

type CategoryDecision = Pick<typeof categoryDecisions.$inferSelect, 'category' | 'createdAt'>
type CategoryDecisionInsert = Pick<
  typeof categoryDecisions.$inferInsert,
  'videoId' | 'category' | 'classificationRevisionId'
>

export const latestCategoryDecisionOrder = [
  desc(categoryDecisions.createdAt),
  desc(categoryDecisions.id),
]

/** 영상 하나의 최신 관리자 분류 결정(LATERAL로 붙인다. 없으면 모델 분류를 쓴다: resolveVideoCategory와 같은 우선순위) */
export function selectLatestCategoryDecision(db: Database, videoId: AnyColumn) {
  return db
    .select({ category: categoryDecisions.category })
    .from(categoryDecisions)
    .where(eq(categoryDecisions.videoId, videoId))
    .orderBy(...latestCategoryDecisionOrder)
    .limit(1)
    .as('latest_category_decision')
}

@Injectable()
export class CategoryDecisionRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listLatestDecisions(videoIds: readonly string[]): Promise<Map<string, CategoryDecision>> {
    const rows = await dbWrite(getTableName(categoryDecisions), '최신 분류 결정 조회', () =>
      this.db
        .selectDistinctOn([categoryDecisions.videoId], {
          videoId: categoryDecisions.videoId,
          category: categoryDecisions.category,
          createdAt: categoryDecisions.createdAt,
        })
        .from(categoryDecisions)
        .where(inArray(categoryDecisions.videoId, videoIds))
        .orderBy(categoryDecisions.videoId, ...latestCategoryDecisionOrder),
    )
    return new Map(rows.map(({ videoId, ...decision }) => [videoId, decision]))
  }

  async saveDecision(decision: CategoryDecisionInsert): Promise<CategoryDecision> {
    const [row] = await dbWrite(getTableName(categoryDecisions), '분류 결정 저장', () =>
      this.db.insert(categoryDecisions).values(decision).returning({
        category: categoryDecisions.category,
        createdAt: categoryDecisions.createdAt,
      }),
    )
    return row
  }
}
