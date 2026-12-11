'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CHANNEL_JUDGMENT_NAV, findChannelJudgmentNavCurrent } from '../model/judgment-stage'

/**
 * 사이드바 "채널 판정" 항목. 보호 화면은 모두 채널 판정(1차·2차와 그 하위)이라 항상 활성으로 보이고,
 * aria-current는 실제 경로로 정한다(레이아웃은 클라이언트 이동 때 다시 실행되지 않아 경로를 브라우저에서 읽는다)
 */
export function ChannelJudgmentNavLink() {
  return (
    <Link
      href={CHANNEL_JUDGMENT_NAV.href}
      aria-current={findChannelJudgmentNavCurrent(usePathname())}
      className="rounded-md bg-zinc-100 px-3 py-2 font-medium dark:bg-zinc-800"
    >
      {CHANNEL_JUDGMENT_NAV.label}
    </Link>
  )
}
