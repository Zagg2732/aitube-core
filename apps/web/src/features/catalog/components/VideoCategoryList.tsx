import type {
  AdminCategoryFilter,
  AdminModelClassification,
  AdminVideoCategoryListResponse,
} from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import Link from 'next/link'
import { FilterTabs } from '@/components/FilterTabs'
import { formatDateTime } from '@/lib/format-date-time'
import {
  CATEGORY_LABELS,
  NO_CATEGORY_LABEL,
  toCategoryListHref,
  type VideoCategory,
} from '../model/video-category'
import type { VideoCategoryFormAction } from '../model/video-category-form'
import { VideoCategoryForm } from './VideoCategoryForm'

interface VideoCategoryListProps {
  result: ApiResult<AdminVideoCategoryListResponse>
  category?: AdminCategoryFilter
  toVideoHref: (videoId: string) => string
  saveAction: VideoCategoryFormAction
}

interface CategoryFilterOption {
  category?: AdminCategoryFilter
  label: string
}

const CATEGORY_FILTERS: readonly CategoryFilterOption[] = [
  { label: '전체' },
  ...(Object.keys(CATEGORY_LABELS) as VideoCategory[]).map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
  })),
  { category: 'none', label: NO_CATEGORY_LABEL },
]

const SOURCE_LABELS = { admin: '관리자', model: '모델' }

export function VideoCategoryList({
  result,
  category,
  toVideoHref,
  saveAction,
}: VideoCategoryListProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto whitespace-nowrap">
        <FilterTabs
          label="영상 분류 필터"
          tabs={CATEGORY_FILTERS.map((filter) => ({
            key: filter.category ?? 'all',
            href: toCategoryListHref({ category: filter.category }),
            label: filter.label,
            isCurrent: filter.category === category,
          }))}
        />
      </div>
      {result.ok ? (
        <CategoryPage
          result={result.body}
          category={category}
          toVideoHref={toVideoHref}
          saveAction={saveAction}
        />
      ) : (
        <FailureAlert failure={result.failure} message={result.message} />
      )}
    </div>
  )
}

function CategoryPage({
  result,
  category,
  toVideoHref,
  saveAction,
}: Omit<VideoCategoryListProps, 'result'> & { result: AdminVideoCategoryListResponse }) {
  if (result.items.length === 0) {
    return <p className="text-sm text-zinc-500">해당 조건의 영상이 없습니다.</p>
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-xl text-left text-sm">
          <caption className="sr-only">영상별 최종 분류와 모델 판정</caption>
          <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
            <tr>
              <th scope="col" className="py-2 pr-4 font-medium">
                영상
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                최종 분류
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                모델 판정
              </th>
              <th scope="col" className="py-2 font-medium">
                분류 변경
              </th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((item) => (
              <tr
                key={item.videoId}
                className="border-b border-zinc-100 align-top dark:border-zinc-900"
              >
                <th scope="row" className="w-1/3 py-3 pr-4 font-normal">
                  <Link
                    href={toVideoHref(item.videoId)}
                    className="font-medium underline underline-offset-2"
                  >
                    {item.title || item.videoId}
                  </Link>
                  <p className="mt-1 text-zinc-500">{item.channelTitle || '채널명 없음'}</p>
                </th>
                <td className="py-3 pr-4">
                  <p className="font-medium">
                    {item.category === null ? NO_CATEGORY_LABEL : CATEGORY_LABELS[item.category]}
                  </p>
                  {item.source !== null && (
                    <p className="text-zinc-500">{SOURCE_LABELS[item.source]}</p>
                  )}
                  {item.decidedAt !== null && (
                    <time
                      dateTime={item.decidedAt}
                      className="text-xs whitespace-nowrap text-zinc-500"
                    >
                      {formatDateTime(item.decidedAt)}
                    </time>
                  )}
                </td>
                <td className="w-1/3 py-3 pr-4">
                  <ModelClassification classification={item.modelClassification} />
                </td>
                <td className="py-3">
                  <VideoCategoryForm
                    category={item.category}
                    action={saveAction.bind(null, item.videoId)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.nextCursor !== null && (
        <Link
          href={toCategoryListHref({ category, cursor: result.nextCursor })}
          className="self-start rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700"
        >
          다음 쪽
        </Link>
      )}
    </>
  )
}

function ModelClassification({
  classification,
}: {
  classification: AdminModelClassification | null
}) {
  if (classification === null) return <span className="text-zinc-500">판정 없음</span>

  return (
    <details>
      <summary className="cursor-pointer">{CATEGORY_LABELS[classification.category]}</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 wrap-anywhere">
        <dt className="text-zinc-500">2순위</dt>
        <dd>
          {classification.runnerUp === null ? '없음' : CATEGORY_LABELS[classification.runnerUp]}
        </dd>
        <dt className="text-zinc-500">이유</dt>
        <dd>{classification.reason}</dd>
        <dt className="text-zinc-500">모델</dt>
        <dd>{classification.model}</dd>
        <dt className="text-zinc-500">프롬프트 버전</dt>
        <dd>{classification.promptVersion}</dd>
      </dl>
    </details>
  )
}
