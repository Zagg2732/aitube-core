'use client'

import type {
  DiscoverySearchDefaultsResponse,
  DiscoverySearchParams,
  DiscoverySearchRequest,
  DiscoverySearchResponse,
} from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { HttpStatus } from '@aitube/web-shared/http-status'
import { useEffect, useRef, useState, useTransition } from 'react'
import {
  findCurrentSearchPage,
  findNextSearchPage,
  formatDiscoverySearchSummary,
  formatLocalDate,
  formatSearchPageProgress,
  millisecondsUntilLocalMidnight,
  parseStoredSearchPage,
  SEARCH_COPY,
  SEARCH_ORDER_LABELS,
  SEARCH_PAGE_STORAGE_KEY,
  SEARCH_TOPIC_LABELS,
  type StoredSearchPage,
} from '../model/discovery-search'

interface DiscoverySearchFormProps {
  defaults: DiscoverySearchDefaultsResponse
  action: (search: DiscoverySearchRequest) => Promise<ApiResult<DiscoverySearchResponse>>
}

export function DiscoverySearchForm({ defaults, action }: DiscoverySearchFormProps) {
  const { orders, topicIds, ...defaultParams } = defaults
  const initialParams = useRef(defaultParams)
  const [params, setParams] = useState(defaultParams)
  const [page, setPage] = useState<StoredSearchPage | null>(null)
  const [result, setResult] = useState<ApiResult<DiscoverySearchResponse>>()
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    const saved = findCurrentSearchPage(
      readStoredPage(),
      initialParams.current,
      formatLocalDate(new Date()),
    )
    if (saved !== null) {
      setPage(saved)
      return
    }
    writeStoredPage(null)
  }, [])

  useEffect(() => {
    if (page === null) return
    const timer = window.setTimeout(() => {
      writeStoredPage(null)
      setPage(null)
    }, millisecondsUntilLocalMidnight(new Date()))
    return () => window.clearTimeout(timer)
  }, [page])

  function changeSearch(next: DiscoverySearchParams) {
    writeStoredPage(null)
    setPage(null)
    setParams(next)
  }

  function collectSearchPage(shouldContinue: boolean) {
    if (isPending) return
    const date = formatLocalDate(new Date())
    const previousPage = shouldContinue ? findCurrentSearchPage(page, params, date) : null
    const pageToken = previousPage?.token ?? null
    if (shouldContinue && pageToken === null) {
      writeStoredPage(null)
      setPage(null)
      return
    }

    setResult(undefined)
    startTransition(async () => {
      const response = await action(pageToken === null ? params : { ...params, pageToken })
      if (response.ok) {
        const nextPage = findNextSearchPage(
          response.body.nextPageToken,
          previousPage,
          params,
          date,
          formatLocalDate(new Date()),
        )
        writeStoredPage(nextPage)
        setPage(nextPage)
      } else if (response.failure === 'http' && response.status === HttpStatus.CONFLICT) {
        writeStoredPage(null)
        setPage(null)
      }
      setResult(response)
    })
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        collectSearchPage(false)
      }}
      className="rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800"
    >
      <fieldset disabled={isPending} className="flex flex-col gap-3">
        <legend className="mb-3 font-medium">{SEARCH_COPY.heading}</legend>
        <label className="flex flex-col gap-1">
          {SEARCH_COPY.query}
          <textarea
            value={params.query}
            onChange={(event) => changeSearch({ ...params, query: event.target.value })}
            rows={3}
            className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            {SEARCH_COPY.order}
            <select
              value={params.order}
              onChange={(event) => {
                const order = orders.find((option) => option === event.target.value)
                if (order !== undefined) changeSearch({ ...params, order })
              }}
              className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
            >
              {orders.map((order) => (
                <option key={order} value={order}>
                  {SEARCH_ORDER_LABELS[order]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {SEARCH_COPY.topic}
            <select
              value={params.topicId ?? ''}
              onChange={(event) => {
                const topicId = topicIds.find((option) => (option ?? '') === event.target.value)
                if (topicId !== undefined) changeSearch({ ...params, topicId })
              }}
              className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
            >
              {topicIds.map((topicId) => (
                <option key={topicId ?? ''} value={topicId ?? ''}>
                  {topicId === null ? SEARCH_COPY.noTopic : SEARCH_TOPIC_LABELS[topicId]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {SEARCH_COPY.region}
            <input
              value={params.regionCode}
              onChange={(event) => changeSearch({ ...params, regionCode: event.target.value })}
              className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>
          <label className="flex flex-col gap-1">
            {SEARCH_COPY.language}
            <input
              value={params.relevanceLanguage}
              onChange={(event) =>
                changeSearch({ ...params, relevanceLanguage: event.target.value })
              }
              className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {SEARCH_COPY.first}
          </button>
          <button
            type="button"
            disabled={!page?.token}
            onClick={() => collectSearchPage(true)}
            className="rounded-md border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700"
          >
            {SEARCH_COPY.more}
          </button>
          <p className="text-zinc-500">{SEARCH_COPY.quota}</p>
        </div>
      </fieldset>
      {page && (
        <div role="status" className="mt-3 text-zinc-500">
          <p>{formatSearchPageProgress(page)}</p>
          {page.token === null && <p>{SEARCH_COPY.lastPage}</p>}
        </div>
      )}
      <p role="status" className="empty:hidden mt-3 text-zinc-500">
        {formatSearchStatus(isPending, result)}
      </p>
      {!isPending && result && !result.ok && (
        <div className="mt-3">
          <FailureAlert failure={result.failure} message={result.message} />
        </div>
      )}
    </form>
  )
}

function formatSearchStatus(
  isPending: boolean,
  result: ApiResult<DiscoverySearchResponse> | undefined,
): string {
  if (isPending) return SEARCH_COPY.pending
  return result?.ok ? formatDiscoverySearchSummary(result.body) : ''
}

function readStoredPage(): StoredSearchPage | null {
  try {
    return parseStoredSearchPage(window.localStorage.getItem(SEARCH_PAGE_STORAGE_KEY))
  } catch {
    return null
  }
}

function writeStoredPage(page: StoredSearchPage | null) {
  try {
    if (page === null) window.localStorage.removeItem(SEARCH_PAGE_STORAGE_KEY)
    else window.localStorage.setItem(SEARCH_PAGE_STORAGE_KEY, JSON.stringify(page))
  } catch {
    // 브라우저 저장소를 사용할 수 없는 환경에서도 현재 화면에서는 계속 수집할 수 있다.
  }
}
