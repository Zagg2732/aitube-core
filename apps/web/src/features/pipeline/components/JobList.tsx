import type { AdminJob, AdminJobFilter, AdminJobListResponse } from '@aitube/contracts'
import Link from 'next/link'
import { FailureAlert } from '@/components/FailureAlert'
import { FilterTabs } from '@/components/FilterTabs'
import { formatDateTime } from '@/lib/format-date-time'
import type { ApiResult } from '@/lib/public-api-client'
import { canRerunTranscribe, formatJobFailure, formatJobState } from '../model/job-display'
import { JOB_FILTER_TABS, toJobFilterHref } from '../model/job-filter'
import { JOB_RERUN_FORM_ID, JOB_RETRY_FORM_ID, type JobFormAction } from '../model/job-forms'
import { toVideoResultHref } from '../model/video-result-query'
import { JobActionResult } from './JobActionResult'

interface JobListProps {
  result: ApiResult<AdminJobListResponse>
  filter: AdminJobFilter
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
 * 영상 처리 목록: 전체·진행 중·실패 탭(?status=) + 재시도·재전사 결과 + 영상 1개 = 1행
 * (영상 ID는 결과 상세 링크, 전사·요약의 상태·세대·시도·실패·재시도, 맨 오른쪽 재전사).
 * 결과는 행 밖에 둔다. 필터에서 재시도·재전사가 성공하거나 409면 갱신된 목록에서 그 행이 빠질 수 있기 때문이다
 */
export function JobList({ result, filter: current, retryAction, rerunAction }: JobListProps) {
  if (!result.ok) return <FailureAlert failure={result.failure} message={result.message} />

  const { items } = result.body
  return (
    <div className="flex flex-col gap-4">
      <FilterTabs
        label="영상 처리 상태"
        tabs={JOB_FILTER_TABS.map((tab) => ({
          key: tab.filter,
          href: toJobFilterHref(tab.filter),
          label: tab.label,
          isCurrent: tab.filter === current,
        }))}
      />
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
        <p className="text-sm text-zinc-500">해당 조건의 영상이 없습니다.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">영상별 전사·요약 진행 상황(최근 변경순 50건)</caption>
          <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
            <tr>
              <th scope="col" className="py-2 pr-3 font-medium">
                영상 ID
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
                마지막 변경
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
                <td className="py-2 pr-3 font-mono">
                  <Link
                    href={toVideoResultHref(item.videoId)}
                    prefetch={false}
                    className="underline"
                  >
                    {item.videoId}
                  </Link>
                </td>
                <td className="py-2 pr-3">{item.title ?? ''}</td>
                <JobCell job={item.transcribe} kindLabel="전사" />
                <JobCell job={item.summarize} kindLabel="요약" />
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(item.updatedAt)}</td>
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
    </div>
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
