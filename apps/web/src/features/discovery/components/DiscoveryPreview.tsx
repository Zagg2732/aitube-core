import type { Decision } from '@aitube/contracts'
import Link from 'next/link'
import type { DiscoveryPreviewResult } from '../api/discovery-preview'
import { ChannelCard } from './ChannelCard'

const TABS: { decision: Decision; label: string }[] = [
  { decision: 'pass', label: 'PASS' },
  { decision: 'review', label: 'REVIEW' },
  { decision: 'reject', label: 'REJECT' },
]

interface DiscoveryPreviewProps {
  result: DiscoveryPreviewResult
  tab: Decision
}

/** 1차 필터 프리뷰: 요약 카운트 + ?tab= 링크 탭 + 해당 판정의 채널 목록 */
export function DiscoveryPreview({ result, tab }: DiscoveryPreviewProps) {
  if (!result.ok) {
    return (
      <section className="rounded-lg border border-red-300 bg-red-50 p-5 text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-50">
        <h2 className="mb-1 font-medium">API에 연결할 수 없습니다</h2>
        <p className="text-sm">{result.message}</p>
      </section>
    )
  }

  const { summary, channels, ruleVersion, missingChannelIds } = result.data
  const visible = channels.filter((channel) => channel.decision === tab)

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-500">
        규칙 {ruleVersion} · 판정 {summary.total}개 · 상세 누락 {missingChannelIds.length}개
      </p>
      <nav className="flex gap-2">
        {TABS.map(({ decision, label }) => (
          <Link
            key={decision}
            href={`?tab=${decision}`}
            aria-current={decision === tab ? 'page' : undefined}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm aria-[current=page]:bg-zinc-900 aria-[current=page]:text-white dark:border-zinc-700 dark:aria-[current=page]:bg-zinc-100 dark:aria-[current=page]:text-zinc-900"
          >
            {label} {summary[decision]}
          </Link>
        ))}
      </nav>
      {visible.length === 0 ? (
        <p className="text-sm text-zinc-500">해당 판정의 채널이 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((channel) => (
            <ChannelCard key={channel.channelId} channel={channel} />
          ))}
        </ul>
      )}
    </div>
  )
}
