// 관리자 잡 목록(GET /admin/pipeline/jobs)의 쿼리 값과 한 쪽 조립. 잡 행은 pipeline(PipelineJobListService)이, 정렬 키·통계는
// catalog 저장소가 만든다. 응답 계약은 @aitube/contracts pipeline.ts다.
import type {
  AdminJobFilter,
  AdminJobPageSize,
  AdminJobSort,
  AdminVideoJobs,
} from '@aitube/contracts'

export const ADMIN_JOB_FILTERS = [
  'all',
  'active',
  'failed',
] as const satisfies readonly AdminJobFilter[]

export const ADMIN_JOB_SORTS = [
  'processed',
  'uploaded',
  'views',
  'likes',
] as const satisfies readonly AdminJobSort[]

// biome-ignore lint/style/noMagicNumbers: 계약 AdminJobPageSize 값 목록 자체(이름 상수)
export const ADMIN_JOB_PAGE_SIZES = [10, 30, 50, 100] as const satisfies readonly AdminJobPageSize[]

export const DEFAULT_ADMIN_JOB_PAGE_SIZE: AdminJobPageSize = 50

/** page 상한: OFFSET이 PG 범위를 넘지 않게(최대 쪽 크기 100 × 이 값 = 100만 편, 현 규모의 수백 배) */
export const ADMIN_JOB_MAX_PAGE = 10_000

/** 쪽 한 행의 정렬 키·통계(저장소가 읽은 값) */
export interface AdminJobListEntry {
  videoId: string
  publishedAt: Date | null
  viewCount: bigint | null
  likeCount: bigint | null
}

type VideoJobsRow = Omit<AdminVideoJobs, 'publishedAt' | 'viewCount' | 'likeCount'>

/**
 * 정렬된 쪽(entries)의 순서대로 잡 행에 게시 시각·조회수·좋아요를 붙인다. 표시 값은 정렬 키와 같은 값이다.
 * 잡 행이 없는 영상(두 조회 사이에 생길 수 없다: 잡은 지우지 않는다)은 싣지 않는다
 */
export function toAdminJobListItems(
  entries: readonly AdminJobListEntry[],
  jobs: ReadonlyMap<string, VideoJobsRow>,
): AdminVideoJobs[] {
  return entries.flatMap((entry) => {
    const row = jobs.get(entry.videoId)
    if (row === undefined) return []
    return [
      {
        ...row,
        publishedAt: entry.publishedAt?.toISOString() ?? null,
        viewCount: entry.viewCount === null ? null : Number(entry.viewCount),
        likeCount: entry.likeCount === null ? null : Number(entry.likeCount),
      },
    ]
  })
}
