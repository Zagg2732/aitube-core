// 관리자 잡 목록(GET /admin/pipeline/jobs)의 pipeline 몫: 필터를 건 후보 서브쿼리와 한 쪽 영상들의 대표 잡 행. 정렬·쪽 나누기·통계는
// catalog가 이 후보에 붙인다(PipelineJobListService). 대표 잡은 결과 상세와 같은 selectLatestJobPerVideo(종류별 마지막 변경 잡)다.
import type { AdminJobState, TranscriptRepetition } from '@aitube/contracts'
import { Inject, Injectable } from '@nestjs/common'
import { type AnyColumn, desc, eq, getTableName, inArray, or, type SQL, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import type { VideoJobListRow } from '../domain/job-list.js'
import { jobs, transcriptRevisions } from '../schema/pipeline.schema.js'
import { selectLatestJobPerVideo } from './pipeline.repository.js'

@Injectable()
export class JobListRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 관리자 잡 목록 후보(정렬·쪽 나누기 전 서브쿼리, 영상 1개 = 1행): 전사 잡이 있는 영상마다 videoId, 최종 처리 시각(종류별 마지막
   * 변경 잡 둘 중 늦은 변경 시각), 게시 시각. states가 있으면 두 대표 잡 중 하나라도 그 상태인 영상만 남긴다.
   * 요약 잡은 전사 complete에서만 만들어지므로 요약 잡만 있는 영상은 없다. catalog가 통계를 붙여 정렬·쪽 나누기·개수를 센다
   */
  buildJobListCandidates(
    states: readonly AdminJobState[] | null,
    videoPublishedAt: (videoId: AnyColumn) => SQL<Date | null>,
  ) {
    const transcribe = selectLatestJobPerVideo(this.#db, 'transcribe')
    const summarize = selectLatestJobPerVideo(this.#db, 'summarize')
    return this.#db
      .select({
        videoId: transcribe.videoId,
        // GREATEST는 NULL을 건너뛴다: 요약 잡이 없으면 전사 잡 시각
        processedAt: sql<Date>`GREATEST(${transcribe.updatedAt}, ${summarize.updatedAt})`.as(
          'processed_at',
        ),
        publishedAt: videoPublishedAt(transcribe.videoId).as('published_at'),
      })
      .from(transcribe)
      .leftJoin(summarize, eq(summarize.videoId, transcribe.videoId))
      .where(
        states === null
          ? undefined
          : or(inArray(transcribe.state, states), inArray(summarize.state, states)),
      )
      .as('job_list_candidate')
  }

  /**
   * 관리자 잡 목록 행(영상 1개 = 1행): 영상마다 종류별 마지막 변경 잡(전사·요약)과 전사 잡의 최신 세대 리비전 반복(리비전이 없으면
   * null). 순서는 정하지 않는다(쪽의 순서는 catalog가 정한다). 전사 잡이 없는 videoId는 빠진다
   */
  async listVideoJobs(videoIds: readonly string[]): Promise<VideoJobListRow[]> {
    if (videoIds.length === 0) return []
    const transcribe = selectLatestJobPerVideo(this.#db, 'transcribe')
    const summarize = selectLatestJobPerVideo(this.#db, 'summarize')
    const latestRepetition = this.#db
      .select({ repetition: transcriptRevisions.repetition })
      .from(transcriptRevisions)
      .where(eq(transcriptRevisions.jobKey, transcribe.jobKey))
      .orderBy(desc(transcriptRevisions.generation))
      .limit(1)
    const rows = await dbWrite(getTableName(jobs), '잡 목록 조회', () =>
      this.#db
        .select({
          videoId: transcribe.videoId,
          transcribe: {
            jobKey: transcribe.jobKey,
            state: transcribe.state,
            generation: transcribe.generation,
            attempt: transcribe.attempt,
            failureKind: transcribe.failureKind,
            failureStage: transcribe.failureStage,
            updatedAt: transcribe.updatedAt,
          },
          summarize: {
            jobKey: summarize.jobKey,
            state: summarize.state,
            generation: summarize.generation,
            attempt: summarize.attempt,
            failureKind: summarize.failureKind,
            failureStage: summarize.failureStage,
            updatedAt: summarize.updatedAt,
          },
          transcriptRepetition: sql<TranscriptRepetition | null>`(${latestRepetition})`,
        })
        .from(transcribe)
        .leftJoin(summarize, eq(summarize.videoId, transcribe.videoId))
        .where(inArray(transcribe.videoId, videoIds)),
    )
    // 전사 쪽은 NOT NULL 열이다(drizzle은 서브쿼리 from의 열을 nullable로 추론한다). 요약 쪽은 left join이라 짝이 없으면
    // drizzle이 객체 전체를 null로 준다
    return rows as VideoJobListRow[]
  }
}
