// 검색 색인(search 기능)이 읽는 영상별 원천 리비전: 대표 요약 잡의 최신 세대 요약 리비전과, 대표 전사 잡의 반복이 아닌 최신 세대
// 전사 리비전. 요약 리비전이 없는 영상은 공개되지 않으므로 원천에서 뺀다. 리비전은 불변이라 잠그지 않는다.
import type { NormalizedSummary, NormalizedTranscriptSegment } from '@aitube/job-contracts'
import { Inject, Injectable } from '@nestjs/common'
import { desc, eq, getTableName, isNull, sql } from 'drizzle-orm'
import { type Database, DB } from '../../../common/database/database.module.js'
import { dbWrite } from '../../../common/database/db-write.js'
import { summaryRevisions, transcriptRevisions } from '../schema/pipeline.schema.js'
import { selectLatestSummaryPerVideo } from './latest-summary.repository.js'
import { selectLatestJobPerVideo } from './pipeline.repository.js'

/** 색인할 원천 본문. 반복이 아닌 전사 리비전이 없으면 transcript 쪽은 null·빈 배열이다 */
export interface SearchSourceRow {
  videoId: string
  transcriptRevisionId: number | null
  segments: NormalizedTranscriptSegment[]
  summaryRevisionId: number
  summary: NormalizedSummary
}

@Injectable()
export class SearchSourceRepository {
  readonly #db: Database

  constructor(@Inject(DB) db: Database) {
    this.#db = db
  }

  /**
   * 영상별 원천 리비전 ID 서브쿼리(videoId·transcriptRevisionId·summaryRevisionId). search가 색인 기록과 대조한다.
   * 별칭 열은 Drizzle이 서브쿼리 이름 없이 참조하므로, 바깥에서 같이 쓰는 search.video_index 열과 겹치지 않는 이름을 준다
   */
  buildSearchSources(videoId?: string) {
    const summary = selectLatestSummaryPerVideo(this.#db, videoId)
    const transcript = selectLatestCleanTranscriptPerVideo(this.#db, videoId)
    return this.#db
      .select({
        videoId: summary.videoId,
        // bigint 별칭은 pg가 문자열로 돌려주므로 숫자로 바꾼다(NULL은 그대로)
        transcriptRevisionId: sql<number | null>`${transcript.revisionId}`
          .mapWith(Number)
          .as('source_transcript_revision_id'),
        summaryRevisionId: sql<number>`${summary.revisionId}`
          .mapWith(Number)
          .as('source_summary_revision_id'),
      })
      .from(summary)
      .leftJoin(transcript, eq(transcript.videoId, summary.videoId))
      .as('search_source')
  }

  async findSearchSource(videoId: string): Promise<SearchSourceRow | null> {
    const source = this.buildSearchSources(videoId)
    const [row] = await dbWrite(getTableName(summaryRevisions), '검색 원천 조회', () =>
      this.#db
        .select({
          videoId: source.videoId,
          transcriptRevisionId: source.transcriptRevisionId,
          transcript: transcriptRevisions.transcript,
          summaryRevisionId: source.summaryRevisionId,
          summary: summaryRevisions.summary,
        })
        .from(source)
        .innerJoin(summaryRevisions, eq(summaryRevisions.id, source.summaryRevisionId))
        .leftJoin(transcriptRevisions, eq(transcriptRevisions.id, source.transcriptRevisionId)),
    )
    if (row === undefined) return null
    const { transcript, ...rest } = row
    return { ...rest, segments: transcript?.segments ?? [] }
  }
}

/**
 * 영상마다 대표 전사 잡의 반복이 아닌 최신 세대 전사 리비전 하나. 반복 전사는 요약하지 않으므로(구조 정본 §7 전사 반복 감지)
 * 검색에도 쓰지 않고, 재전사가 반복이면 앞 세대의 정상 전사가 남는다
 */
function selectLatestCleanTranscriptPerVideo(db: Database, videoId?: string) {
  const transcribe = selectLatestJobPerVideo(db, 'transcribe', videoId)
  return db
    .selectDistinctOn([transcriptRevisions.videoId], {
      videoId: transcriptRevisions.videoId,
      revisionId: sql<number>`${transcriptRevisions.id}`.as('transcript_revision_id'),
    })
    .from(transcriptRevisions)
    .innerJoin(transcribe, eq(transcribe.jobKey, transcriptRevisions.jobKey))
    .where(isNull(transcriptRevisions.repetition))
    .orderBy(transcriptRevisions.videoId, desc(transcriptRevisions.generation))
    .as('clean_transcript')
}
