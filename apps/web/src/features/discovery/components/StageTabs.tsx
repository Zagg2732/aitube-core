import Link from 'next/link'
import { type JudgmentStage, STAGE_TABS } from '../model/judgment-stage'

interface StageTabsProps {
  current: JudgmentStage
  /** 없으면(API 실패 등) 건수를 표시하지 않는다 */
  counts?: Record<JudgmentStage, number>
}

/** 채널 판정 단계 탭: ① 1차 → ② 2차. 현재 단계를 강조하고 화살표로 순서를 보여준다 */
export function StageTabs({ current, counts }: StageTabsProps) {
  return (
    <nav aria-label="채널 판정 단계" className="flex items-center gap-2 text-sm">
      {STAGE_TABS.map((tab, index) => (
        <span key={tab.stage} className="flex items-center gap-2">
          {index > 0 && (
            <span aria-hidden="true" className="text-zinc-400">
              →
            </span>
          )}
          <Link
            href={tab.href}
            aria-current={tab.stage === current ? 'step' : undefined}
            className="rounded-md border border-zinc-300 px-3 py-1.5 aria-[current=step]:bg-zinc-900 aria-[current=step]:font-semibold aria-[current=step]:text-white dark:border-zinc-700 dark:aria-[current=step]:bg-zinc-100 dark:aria-[current=step]:text-zinc-900"
          >
            {tab.label}
            {counts ? ` ${counts[tab.stage]}` : ''}
          </Link>
        </span>
      ))}
    </nav>
  )
}
