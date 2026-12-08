import type { RawLogDetail, RawLogListResponse } from '@aitube/contracts'
import Link from 'next/link'
import type { RawLogResult } from '../api/raw-log'
import { formatRawLogDetail, rawLogDetailHref } from './raw-log-view'

interface RawLogViewProps {
  list: RawLogResult<RawLogListResponse>
  detail: RawLogResult<RawLogDetail> | null
}

function Notice({ children }: { children: string }) {
  return <p className="rounded-lg border border-zinc-300 p-4 text-sm">{children}</p>
}

export function RawLogView({ list, detail }: RawLogViewProps) {
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">원본 목록</h2>
        {!list.ok ? (
          <Notice>{list.message}</Notice>
        ) : list.data.items.length === 0 ? (
          <Notice>보관 중인 원본이 없습니다. 30일이 지나면 자동 삭제됩니다.</Notice>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {list.data.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={rawLogDetailHref(item.id)}
                  prefetch={false}
                  aria-current={detail?.ok && detail.data.id === item.id ? 'true' : undefined}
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
        )}
      </section>
      {detail && (
        <section className="flex min-w-0 flex-col gap-3">
          <h2 className="text-lg font-semibold">원본 상세</h2>
          {detail.ok ? (
            <pre className="overflow-x-auto rounded-lg bg-zinc-100 p-4 text-sm dark:bg-zinc-900">
              {formatRawLogDetail(detail.data)}
            </pre>
          ) : (
            <Notice>{detail.message}</Notice>
          )}
        </section>
      )}
    </div>
  )
}
