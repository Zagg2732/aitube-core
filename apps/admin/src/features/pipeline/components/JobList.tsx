import type { AdminJob, AdminJobListResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import Link from 'next/link'
import { FailureAlert } from '@/components/FailureAlert'
import { FilterTabs } from '@/components/FilterTabs'
import { ThumbnailLink } from '@/components/ThumbnailLink'
import { formatCount } from '@/lib/format-count'
import { formatDate, formatDateTime } from '@/lib/format-date-time'
import { canRerunTranscribe, formatJobFailure, formatJobState } from '../model/job-display'
import { JOB_RERUN_FORM_ID, JOB_RETRY_FORM_ID, type JobFormAction } from '../model/job-forms'
import {
  getLastJobPage,
  JOB_FILTER_TABS,
  JOB_PAGE_SIZES,
  JOB_SORT_TABS,
  type JobListQuery,
  toJobListSearch,
} from '../model/job-list-query'
import { toVideoResultHref } from '../model/video-result-query'
import { JobActionResult } from './JobActionResult'
import { JobListPagination } from './JobListPagination'

interface JobListProps {
  result: ApiResult<AdminJobListResponse>
  /** 화면 URL 쿼리(필터·정렬·쪽 크기·쪽). 탭·쪽 링크가 나머지 값을 유지한다 */
  query: JobListQuery
  featuredVideoId?: string
  /** 재시도 서버 액션(app에서 주입) */
  retryAction: JobFormAction
  /** 재전사 서버 액션(app에서 주입) */
  rerunAction: JobFormAction
}

interface JobCellProps {
  job: AdminJob | null
  kindLabel: string
}

/**
 * 영상마다 채널명과 결과 상세로 연결되는 제목·썸네일, 전사·요약 상태, 정렬 근거(최종 처리·업로드일·조회수·좋아요)를 한 행에 표시한다.
 * 필터·정렬·쪽 크기 탭은 링크이고, 바꾸면 1쪽으로 간다. 쪽 이동은 목록 아래에 둔다.
 * 결과는 행 밖에 둔다. 필터에서 재시도·재전사가 성공하거나 409면 갱신된 목록에서 그 행이 빠질 수 있기 때문이다
 */
export function JobList({
  result,
  query,
  featuredVideoId,
  retryAction,
  rerunAction,
}: JobListProps) {
  if (!result.ok) return <FailureAlert failure={result.failure} message={result.message} />

  const { items, total } = result.body
  return (
    <div className="flex flex-col gap-4">
      <FilterTabs
        label="영상 처리 상태"
        current="true"
        tabs={JOB_FILTER_TABS.map((tab) => ({
          key: tab.filter,
          href: toJobListSearch({ ...query, status: tab.filter, page: 1 }),
          label: tab.label,
          isCurrent: tab.filter === query.status,
        }))}
      />
      <div className="flex flex-wrap items-center gap-4">
        <FilterTabs
          label="정렬"
          current="true"
          tabs={JOB_SORT_TABS.map((tab) => ({
            key: tab.sort,
            href: toJobListSearch({ ...query, sort: tab.sort, page: 1 }),
            label: tab.label,
            isCurrent: tab.sort === query.sort,
          }))}
        />
        <FilterTabs
          label="쪽 크기"
          current="true"
          tabs={JOB_PAGE_SIZES.map((size) => ({
            key: String(size),
            href: toJobListSearch({ ...query, size, page: 1 }),
            label: `${size}편`,
            isCurrent: size === query.size,
          }))}
        />
        <p className="text-sm text-zinc-500">전체 {formatCount(total, '')}편</p>
      </div>
      <JobActionResult
        formId={JOB_RETRY_FORM_ID}
        action={retryAction}
        pendingMessage="재시도 중…"
      />
      <JobActionResult
        formId={JOB_RERUN_FORM_ID}
        action={rerunAction}
        pendingMessage="재전사 요청 중…"
      />
      {items.length === 0 ? (
        <EmptyJobList query={query} total={total} />
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">
            영상별 채널명·제목, 전사·요약 진행 상황과 정렬 근거(최종 처리
            시각·업로드일·조회수·좋아요)
          </caption>
          <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
            <tr>
              <th scope="col" className="py-2 pr-3 font-medium">
                채널명
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                제목
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                전사
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                요약
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                최종 처리
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                업로드일
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                조회수
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                좋아요
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                영상 ID
              </th>
              <th scope="col" className="py-2 font-medium">
                재전사
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr
                key={item.videoId}
                className="border-b border-zinc-100 align-top dark:border-zinc-900"
              >
                <td className="py-2 pr-3">{item.channelTitle ?? ''}</td>
                <td className="py-2 pr-3">
                  <div className="flex items-start gap-2">
                    <ThumbnailLink
                      href={toVideoResultHref(item.videoId)}
                      label={item.title || item.videoId}
                      thumbnailUrl={item.thumbnailUrl}
                    />
                    {item.videoId === featuredVideoId && (
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">
                        추천
                      </span>
                    )}
                  </div>
                </td>
                <JobCell job={item.transcribe} kindLabel="전사" />
                <JobCell job={item.summarize} kindLabel="요약" />
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(item.updatedAt)}</td>
                <td className="py-2 pr-3 whitespace-nowrap">
                  {item.publishedAt === null ? '' : formatDate(item.publishedAt)}
                </td>
                <td className="py-2 pr-3 text-right">{formatCount(item.viewCount, '')}</td>
                <td className="py-2 pr-3 text-right">{formatCount(item.likeCount, '')}</td>
                <td className="py-2 pr-3 font-mono">{item.videoId}</td>
                <td className="py-2">
                  {canRerunTranscribe(item) && (
                    <button
                      type="submit"
                      form={JOB_RERUN_FORM_ID}
                      name="jobKey"
                      value={item.transcribe.jobKey}
                      className="rounded-md border border-zinc-300 px-2 py-0.5 dark:border-zinc-700"
                    >
                      재전사
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <JobListPagination query={query} total={total} />
    </div>
  )
}

/**
 * 빈 목록 안내. 조건에 맞는 영상이 없을 때와, 영상은 있는데 그사이 목록이 줄어 이 쪽이 끝을 넘었을 때(total > 0)를 나눈다.
 * 후자는 마지막 쪽으로 돌아가는 링크를 준다
 */
function EmptyJobList({ query, total }: { query: JobListQuery; total: number }) {
  if (total === 0) return <p className="text-sm text-zinc-500">해당 조건의 영상이 없습니다.</p>

  const lastPageHref = toJobListSearch({ ...query, page: getLastJobPage(total, query.size) })
  return (
    <p className="text-sm text-zinc-500">
      이 쪽에는 영상이 없습니다 ·{' '}
      <Link href={lastPageHref} className="underline">
        마지막 쪽으로
      </Link>
    </p>
  )
}

/** 전사·요약 한쪽의 상태·세대·시도 횟수·실패 kind·단계와 재시도. 없으면(요약 전) 빈칸 */
function JobCell({ job, kindLabel }: JobCellProps) {
  if (!job) return <td className="py-2 pr-3" />

  const failure = formatJobFailure(job)
  return (
    <td className="py-2 pr-3">
      <div className="flex flex-col gap-1">
        <span>{formatJobState(job)}</span>
        {failure && <span className="text-red-600">{failure}</span>}
        {job.state === 'FAILED' && (
          <button
            type="submit"
            form={JOB_RETRY_FORM_ID}
            name="jobKey"
            value={job.jobKey}
            className="self-start rounded-md border border-zinc-300 px-2 py-0.5 dark:border-zinc-700"
          >
            {kindLabel} 재시도
          </button>
        )}
      </div>
    </td>
  )
}
