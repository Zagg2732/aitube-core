'use client'

import type {
  ApprovedChannelCollectionsResponse,
  DiscoveryUploadsResponse,
} from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import { FailureAlert } from '@aitube/web-shared/components/FailureAlert'
import { useActionState } from 'react'
import {
  APPROVED_COLLECTION_COPY,
  formatApprovedCollectionItem,
  formatDiscoveryUploadsStop,
  formatDiscoveryUploadsSummary,
  UPLOADS_COPY,
} from '../model/discovery-collection'

type BatchResponse = ApprovedChannelCollectionsResponse | DiscoveryUploadsResponse

interface BatchCollectionFormProps {
  kind: 'approved' | 'uploads'
  action: () => Promise<ApiResult<BatchResponse>>
}

export function BatchCollectionForm({ kind, action }: BatchCollectionFormProps) {
  const [result, formAction, isPending] = useActionState(action, undefined)
  const copy = kind === 'approved' ? APPROVED_COLLECTION_COPY : UPLOADS_COPY

  return (
    <form action={formAction} className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={isPending}
          className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {copy.submit}
        </button>
        <p className="text-zinc-500">{copy.quota}</p>
      </div>
      {isPending && <p role="status">{copy.pending}</p>}
      {!isPending && result && <BatchResult result={result} />}
    </form>
  )
}

function BatchResult({ result }: { result: ApiResult<BatchResponse> }) {
  if (!result.ok) return <FailureAlert failure={result.failure} message={result.message} />
  if ('items' in result.body) {
    const { items } = result.body
    if (items.length === 0) return <p role="status">{APPROVED_COLLECTION_COPY.empty}</p>
    return (
      <div role="status">
        <ul className="flex flex-col gap-1">
          {items.map((item) => (
            <li key={item.channelId}>{formatApprovedCollectionItem(item)}</li>
          ))}
        </ul>
      </div>
    )
  }
  const uploads = result.body
  return (
    <>
      <div role="status">
        <p>{formatDiscoveryUploadsSummary(uploads)}</p>
        {uploads.targetCount === 0 && <p>{UPLOADS_COPY.empty}</p>}
        {uploads.failures.length > 0 && (
          <ul className="flex flex-col gap-1">
            {uploads.failures.map(({ channelId, reason }) => (
              <li key={channelId}>
                {channelId} · {reason}
              </li>
            ))}
          </ul>
        )}
      </div>
      {uploads.quotaStop && (
        <p role="alert" className="text-amber-700 dark:text-amber-400">
          {formatDiscoveryUploadsStop(uploads.quotaStop)}
        </p>
      )}
    </>
  )
}
