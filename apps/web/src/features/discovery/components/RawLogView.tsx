import type { RawLogDetail, RawLogListResponse } from '@aitube/contracts'
import type { ApiResult } from '@aitube/web-shared/api-client'
import Link from 'next/link'
import { formatRawLogDetail, toRawLogDetailHref } from '../model/raw-log-display'

/** 상세 영역 상태: 조회 결과, 또는 조회 전에 거른 입력 형식 오류 안내 */
type RawLogDetailState = { ok: true; body: RawLogDetail } | { ok: false; message: string }

interface RawLogViewProps {
  list: ApiResult<RawLogListResponse>
  detail: RawLogDetailState | null
}

interface RawLogListProps {
  list: ApiResult<RawLogListResponse>
  /** 지금 상세로 연 원본 id(목록에서 현재 항목으로 표시) */
  selectedId: string | null
}

export function RawLogView({ list, detail }: RawLogViewProps) {
  const selectedId = detail?.ok ? detail.body.id : null
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">원본 목록</h2>
        <RawLogList list={list} selectedId={selectedId} />
      </section>
      {detail && (
        <section className="flex min-w-0 flex-col gap-3">
          <h2 className="text-lg font-semibold">원본 상세</h2>
          {detail.ok ? (
            <pre className="overflow-x-auto rounded-lg bg-zinc-100 p-4 text-sm dark:bg-zinc-900">
              {formatRawLogDetail(detail.body)}
            </pre>
          ) : (
            <Notice>{detail.message}</Notice>
          )}
        </section>
      )}
    </div>
  )
}

function RawLogList({ list, selectedId }: RawLogListProps) {
  if (!list.ok) return <Notice>{list.message}</Notice>
  if (list.body.items.length === 0) {
    return <Notice>보관 중인 원본이 없습니다. 30일이 지나면 자동 삭제됩니다.</Notice>
  }
  return (
    <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
      {list.body.items.map((item) => (
        <li key={item.id}>
          <Link
            href={toRawLogDetailHref(item.id)}
            prefetch={false}
            aria-current={item.id === selectedId ? 'true' : undefined}
            className="block p-3 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <span className="font-medium">
              {item.resource} · HTTP {item.status} · {item.ok ? '성공' : '실패'}
            </span>
            <span className="mt-1 block text-sm text-zinc-500">
              수집 <time dateTime={item.fetchedAt}>{item.fetchedAt}</time> · 만료 예정{' '}
              <time dateTime={item.expiresAt}>{item.expiresAt}</time>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function Notice({ children }: { children: string }) {
  return <p className="rounded-lg border border-zinc-300 p-4 text-sm">{children}</p>
}
