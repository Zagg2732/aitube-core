import type { AdminJob, AdminJobFilter, AdminJobListResponse } from '@aitube/contracts'
import { FailureAlert } from '@/components/FailureAlert'
import { FilterTabs } from '@/components/FilterTabs'
import { formatDateTime } from '@/lib/format-date-time'
import type { ApiResult } from '@/lib/public-api-client'
import { formatJobFailure, JOB_STATE_LABELS } from '../model/job-display'
import { JOB_FILTER_TABS, toJobFilterHref } from '../model/job-filter'
import { JOB_RETRY_FORM_ID, type JobFormAction } from '../model/job-forms'
import { JobRetryResult } from './JobRetryResult'

interface JobListProps {
  result: ApiResult<AdminJobListResponse>
  filter: AdminJobFilter
  /** 재시도 서버 액션(app에서 주입) */
  retryAction: JobFormAction
}

interface JobCellProps {
  job: AdminJob | null
  kindLabel: string
}

/**
 * 잡 목록: 전체·진행 중·실패 탭(?status=) + 재시도 결과 + 영상 1개 = 1행(전사·요약 잡의 상태·시도·실패·재시도).
 * 재시도 결과는 행 밖에 둔다. 실패 필터에서 재시도가 성공하거나 409면 갱신된 목록에서 그 행이 빠지기 때문이다
 */
export function JobList({ result, filter: current, retryAction }: JobListProps) {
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
      <JobRetryResult action={retryAction} />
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
              <th scope="col" className="py-2 font-medium">
                마지막 변경
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr
                key={item.videoId}
                className="border-b border-zinc-100 align-top dark:border-zinc-900"
              >
                <td className="py-2 pr-3 font-mono">{item.videoId}</td>
                <td className="py-2 pr-3">{item.title ?? ''}</td>
                <JobCell job={item.transcribe} kindLabel="전사" />
                <JobCell job={item.summarize} kindLabel="요약" />
                <td className="py-2 whitespace-nowrap">{formatDateTime(item.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** 한 종류 잡의 상태·시도 횟수·실패 kind·단계와 재시도. 잡이 없으면(요약 전) 빈칸 */
function JobCell({ job, kindLabel }: JobCellProps) {
  if (!job) return <td className="py-2 pr-3" />

  const failure = formatJobFailure(job)
  return (
    <td className="py-2 pr-3">
      <div className="flex flex-col gap-1">
        <span>
          {JOB_STATE_LABELS[job.state]} · 시도 {job.attempt}회
        </span>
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
