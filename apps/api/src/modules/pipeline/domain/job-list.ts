// 관리자 잡 목록(영상 1개 = 1행) 규칙. 응답 계약은 @aitube/contracts pipeline.ts다. 정렬·쪽 나누기·통계는 catalog가 붙인다.
import type {
  AdminJob,
  AdminJobFilter,
  AdminJobState,
  AdminVideoJobs,
  TranscriptRepetition,
} from '@aitube/contracts'

/** 저장소가 읽은 잡 하나(응답 필드와 마지막 변경 시각) */
export interface JobListEntry extends AdminJob {
  updatedAt: Date
}

/** 저장소가 읽은 영상 한 행: 종류별 마지막 변경 잡과 전사 잡의 최신 세대 리비전 반복 */
export interface VideoJobListRow {
  videoId: string
  transcribe: JobListEntry
  summarize: JobListEntry | null
  transcriptRepetition: TranscriptRepetition | null
}

type JobListVideo = Pick<AdminVideoJobs, 'title' | 'channelTitle' | 'thumbnailUrl'>

/** pipeline이 만드는 목록 한 행. 게시 시각·조회수·좋아요는 정렬 키와 같은 값을 catalog가 붙인다 */
export type PipelineVideoJobs = Omit<AdminVideoJobs, 'publishedAt' | 'viewCount' | 'likeCount'>

/** 필터마다 영상의 잡 중 하나가 가져야 하는 상태. null이면 제한 없음 */
export const ADMIN_JOB_FILTER_STATES: Record<AdminJobFilter, readonly AdminJobState[] | null> = {
  all: null,
  active: ['QUEUED', 'RUNNING'],
  failed: ['FAILED'],
}

/** 목록 한 행 응답. 마지막 변경 시각은 두 잡 중 늦은 쪽이다 */
export function toAdminVideoJobs(
  row: VideoJobListRow,
  video: JobListVideo | null,
): PipelineVideoJobs {
  const { transcribe, summarize } = row
  const updatedAt =
    summarize !== null && summarize.updatedAt > transcribe.updatedAt
      ? summarize.updatedAt
      : transcribe.updatedAt
  return {
    videoId: row.videoId,
    title: video?.title ?? null,
    channelTitle: video?.channelTitle ?? null,
    thumbnailUrl: video?.thumbnailUrl ?? null,
    transcribe: toAdminJob(transcribe),
    summarize: summarize === null ? null : toAdminJob(summarize),
    transcriptRepetition: row.transcriptRepetition,
    updatedAt: updatedAt.toISOString(),
  }
}

function toAdminJob(entry: JobListEntry): AdminJob {
  return {
    jobKey: entry.jobKey,
    state: entry.state,
    generation: entry.generation,
    attempt: entry.attempt,
    failureKind: entry.failureKind,
    failureStage: entry.failureStage,
  }
}
