import { Inject, Injectable } from '@nestjs/common'
import { eq, getTableName } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { pipelineSettings } from '../schema/pipeline.schema.js'

/** pipeline 설정 단일 행(id = 1, 마이그레이션 0006이 만든다) 읽기·변경 */
@Injectable()
export class PipelineSettingsRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 요약 모델을 바꾸고 이전 값을 돌려준다. 설정 행이 없으면(마이그레이션 미적용) null이고 아무것도 쓰지 않는다.
   * 행을 잠그고 읽은 뒤 바꾸므로 동시 변경에서도 이전 값이 정확하다.
   */
  updateSummaryModel(summaryModel: string, at: Date): Promise<string | null> {
    return dbWrite(getTableName(pipelineSettings), '요약 모델 변경', () =>
      this.#db.transaction(async (tx) => {
        const [current] = await tx
          .select({ summaryModel: pipelineSettings.summaryModel })
          .from(pipelineSettings)
          .where(eq(pipelineSettings.id, 1))
          .for('update')
        if (!current) return null
        await tx
          .update(pipelineSettings)
          .set({ summaryModel, updatedAt: at })
          .where(eq(pipelineSettings.id, 1))
        return current.summaryModel
      }),
    )
  }
}
